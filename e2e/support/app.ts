/** Each test gets its own database and its own copy of the built app on a free port. */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { test as base, expect, type BrowserContext, type Page } from '@playwright/test';
import postgres from 'postgres';
import { createSession } from '#lib/server/auth/session.ts';
import { createUser } from '#lib/server/auth/users.ts';
import { createDb, type Db } from '#lib/server/db/index.ts';
import type { User } from '#lib/server/db/schema.ts';
import { freePort } from '../../tests/support/port';

export { expect };

export const PASSWORD = 'correct horse battery';

export type App = { url: string; db: Db };

async function emptyDatabase(): Promise<string> {
	const url = new URL(process.env.E2E_PG_URL!);
	const sql = postgres(url.toString(), { max: 1 });
	const name = `e_${randomUUID().replaceAll('-', '')}`;
	await sql.unsafe(`create database ${name}`);
	await sql.end();
	url.pathname = `/${name}`;
	return url.toString();
}

export const test = base.extend<{ app: App; user: User }>({
	// eslint-disable-next-line no-empty-pattern
	app: async ({}, use) => {
		const databaseUrl = await emptyDatabase();
		const port = await freePort();
		const url = `http://127.0.0.1:${port}`;
		const server = spawn(process.execPath, ['build'], {
			env: {
				...process.env,
				DATABASE_URL: databaseUrl,
				ORIGIN: url,
				HOST: '127.0.0.1',
				PORT: String(port)
			},
			stdio: ['ignore', 'ignore', 'pipe']
		});
		let errors = '';
		server.stderr.on('data', (chunk) => (errors += chunk));
		await expect
			.poll(async () => (await fetch(`${url}/healthz`).catch(() => null))?.status, {
				message: 'the app did not start',
				timeout: 30_000
			})
			.toBe(200);
		const { db, close } = createDb(databaseUrl);

		await use({ url, db });

		await close();
		const exited = new Promise((resolve) => server.once('exit', resolve));
		server.kill();
		await exited;
		expect(errors, 'the server logged errors').toBe('');
	},
	baseURL: async ({ app }, use) => {
		await use(app.url);
	},
	/** A signed-in admin, so `page` starts inside the app. */
	user: async ({ app, context }, use) => {
		const user = await createUser(app.db, {
			username: 'alex',
			displayName: 'Alex',
			password: PASSWORD,
			isAdmin: true
		});
		await signInAs(context, app, user);
		await use(user);
	}
});

export async function signInAs(context: BrowserContext, app: App, user: User): Promise<void> {
	const { token } = await createSession(app.db, user.id);
	await context.addCookies([{ name: 'session', value: token, url: app.url }]);
}

/** With SHOTS_DIR set, saves the screen in light and dark for a person to look at. */
export async function shot(page: Page, name: string): Promise<void> {
	const dir = process.env.SHOTS_DIR;
	if (!dir) return;
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await page.screenshot({ path: `${dir}/${name}-${scheme}.png`, fullPage: true });
	}
	await page.emulateMedia({ colorScheme: null });
}

/** Every control on screen is at least 44px tall, and nothing scrolls sideways. */
export async function expectPhoneFriendly(page: Page): Promise<void> {
	const problems = await page.evaluate(() => {
		const small = [...document.querySelectorAll('a, button, input, select, textarea, summary')]
			.filter((element) => {
				const input = element as HTMLInputElement;
				// A checkbox is tapped through its label.
				const target = input.type === 'checkbox' ? (element.closest('label') ?? element) : element;
				const box = target.getBoundingClientRect();
				return (
					box.width > 1 &&
					input.type !== 'hidden' &&
					!element.closest('.visually-hidden') &&
					element.checkVisibility() &&
					box.height < 43.5
				);
			})
			.map((element) => element.outerHTML.slice(0, 80));
		const wide = document.documentElement.scrollWidth > window.innerWidth;
		return wide ? [...small, 'the page scrolls sideways'] : small;
	});
	expect(problems).toEqual([]);
}
