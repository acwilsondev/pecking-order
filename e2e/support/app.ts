/** Each test gets its own database and its own copy of the built app on a free port. */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test as base, expect, type BrowserContext, type Page } from '@playwright/test';
import postgres from 'postgres';
import { createSession } from '#lib/server/auth/session.ts';
import { createUser } from '#lib/server/auth/users.ts';
import { createDb, type Db } from '#lib/server/db/index.ts';
import type { User } from '#lib/server/db/schema.ts';
import { freePort } from '../../tests/support/port';
import { startFakeTmdb, type FakeTmdb } from '../../tests/support/tmdb';

export { expect };

export const PASSWORD = 'correct horse battery';

/** A made-up poster, coloured by its file name so films can be told apart. */
function poster(url: string): string {
	const hue =
		[...url.slice(url.lastIndexOf('/'))].reduce((sum, c) => sum + c.charCodeAt(0), 0) % 360;
	return `<svg xmlns="http://www.w3.org/2000/svg" width="92" height="138"><rect width="92" height="138" fill="hsl(${hue} 45% 40%)"/><circle cx="46" cy="52" r="24" fill="hsl(${hue} 60% 70%)"/></svg>`;
}

export type App = {
	url: string;
	db: Db;
	/** Asks the app to stop, as `docker stop` does, and waits for it to exit. */
	stop(): Promise<void>;
};

async function emptyDatabase(): Promise<string> {
	const url = new URL(process.env.E2E_PG_URL!);
	const sql = postgres(url.toString(), { max: 1 });
	const name = `e_${randomUUID().replaceAll('-', '')}`;
	await sql.unsafe(`create database ${name}`);
	await sql.end();
	url.pathname = `/${name}`;
	return url.toString();
}

export const test = base.extend<{ tmdb: FakeTmdb; app: App; user: User }>({
	// eslint-disable-next-line no-empty-pattern
	tmdb: async ({}, use) => {
		const fake = await startFakeTmdb();
		await use(fake);
		await fake.close();
	},
	// Posters come from TMDB's image server, which tests never call either.
	context: async ({ context }, use) => {
		await context.route('https://image.tmdb.org/**', (route) =>
			route.fulfill({ contentType: 'image/svg+xml', body: poster(route.request().url()) })
		);
		await use(context);
	},
	app: async ({ tmdb }, use) => {
		const databaseUrl = await emptyDatabase();
		const port = await freePort();
		const url = `http://127.0.0.1:${port}`;
		const signals = pathToFileURL(resolve('tests/support/signals.mjs')).href;
		// TEMPORARY stress diagnostics, not for merging.
		const reports = `${process.env.RUNNER_TEMP ?? '.'}/report-${port}`;
		(await import('node:fs')).mkdirSync(reports, { recursive: true });
		const flags = ['--report-on-signal', `--report-dir=${reports}`];
		const server = spawn(process.execPath, [...flags, '--import', signals, 'build'], {
			env: {
				...process.env,
				DATABASE_URL: databaseUrl,
				ORIGIN: url,
				HOST: '127.0.0.1',
				PORT: String(port),
				TMDB_TEST_BASE_URL: tmdb.url
			},
			stdio: ['ignore', 'ignore', 'pipe', 'ipc']
		});
		let errors = '';
		server.stderr!.on('data', (chunk) => (errors += chunk));
		await expect
			.poll(async () => (await fetch(`${url}/healthz`).catch(() => null))?.status, {
				message: 'the app did not start',
				timeout: 30_000
			})
			.toBe(200);
		const { db, close } = createDb(databaseUrl);

		const exited = new Promise<void>((done) => server.once('exit', () => done()));
		const stop = () => {
			if (server.exitCode === null && server.signalCode === null) {
				if (process.platform === 'win32') server.send('SIGTERM');
				else server.kill('SIGTERM');
			}
			return exited;
		};

		await use({ url, db, stop });

		console.log(`STRESS teardown begins ${port}`);
		await close();
		console.log(`STRESS test database closed ${port}`);
		const began = Date.now();
		const stopped = stop();
		const slow = await Promise.race([
			stopped.then(() => false),
			new Promise<boolean>((r) => setTimeout(() => r(true), 12_000).unref())
		]);
		if (slow) {
			const { execSync } = await import('node:child_process');
			const { readdirSync, readFileSync } = await import('node:fs');
			const sockets = execSync(
				`ss -tanpo | grep -E ':${port}\\b|pid=${server.pid},' || true`
			).toString();
			server.kill('SIGUSR2');
			await new Promise((r) => setTimeout(r, 1500));
			const handles = readdirSync(reports).flatMap((file) =>
				JSON.parse(readFileSync(`${reports}/${file}`, 'utf8')).libuv.filter(
					(h: { is_active: boolean }) => h.is_active
				)
			);
			const said = `STRESS-SLOW port ${port} ${Date.now() - began} ms\nstderr: ${errors}\n${sockets}\n${JSON.stringify(handles)}`;
			console.log(said);
			const gone = await Promise.race([
				stopped.then(() => true),
				new Promise<boolean>((r) => setTimeout(() => r(false), 20_000).unref())
			]);
			console.log(`STRESS exited by itself: ${gone}`);
			if (!gone) server.kill('SIGKILL');
			await stopped;
			throw new Error(said);
		}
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
