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
import { startFakeOpenLibrary, type FakeOpenLibrary } from '../../tests/support/openlibrary';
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

export async function emptyDatabase(): Promise<string> {
	const url = new URL(process.env.E2E_PG_URL!);
	const sql = postgres(url.toString(), { max: 1 });
	const name = `e_${randomUUID().replaceAll('-', '')}`;
	await sql.unsafe(`create database ${name}`);
	await sql.end();
	url.pathname = `/${name}`;
	return url.toString();
}

/**
 * Starts the built app and waits until it says it is listening. An answer from /healthz would not
 * do: the port was free when picked, but another test may have taken it since. Then ours fails to
 * listen, and is started again on another.
 */
export async function startApp(env: Record<string, string>, pickPort = freePort) {
	const signals = pathToFileURL(resolve('tests/support/signals.mjs')).href;
	for (let attempt = 1; ; attempt++) {
		const port = await pickPort();
		const url = `http://127.0.0.1:${port}`;
		const server = spawn(process.execPath, ['--import', signals, 'build'], {
			env: { ...process.env, ...env, ORIGIN: url, HOST: '127.0.0.1', PORT: String(port) },
			stdio: ['ignore', 'pipe', 'pipe', 'ipc']
		});
		// Listened for from the start: a process that has already gone says so only once.
		const exited = new Promise<void>((done) => server.once('close', () => done()));
		let errors = '';
		server.stderr!.on('data', (chunk) => (errors += chunk));
		let output = '';
		const listening = await new Promise<boolean>((answer) => {
			server.stdout!.on('data', (chunk) => {
				output += chunk;
				if (output.includes('Listening on')) answer(true);
			});
			void exited.then(() => answer(false));
		});
		if (listening) {
			const stop = () => {
				if (server.exitCode === null && server.signalCode === null) {
					if (process.platform === 'win32') server.send('SIGTERM');
					else server.kill('SIGTERM');
				}
				return exited;
			};
			return { url, stop, errors: () => errors };
		}
		if (attempt === 3 || !errors.includes('EADDRINUSE')) {
			throw new Error(`the app did not start: ${errors}`);
		}
	}
}

export const test = base.extend<{ tmdb: FakeTmdb; library: FakeOpenLibrary; app: App; user: User }>(
	{
		// eslint-disable-next-line no-empty-pattern
		library: async ({}, use) => {
			const fake = await startFakeOpenLibrary();
			await use(fake);
			await fake.close();
		},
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
			await context.route('https://covers.openlibrary.org/**', (route) =>
				route.fulfill({ contentType: 'image/svg+xml', body: poster(route.request().url()) })
			);
			await use(context);
		},
		app: async ({ tmdb, library }, use) => {
			const databaseUrl = await emptyDatabase();
			const { url, stop, errors } = await startApp({
				DATABASE_URL: databaseUrl,
				TMDB_TEST_BASE_URL: tmdb.url,
				OPENLIBRARY_TEST_BASE_URL: library.url
			});
			const { db, close } = createDb(databaseUrl);

			await use({ url, db, stop });

			await close();
			await stop();
			expect(errors(), 'the server logged errors').toBe('');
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
	}
);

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
				// A checkbox or radio button is tapped through its label.
				const tickable = input.type === 'checkbox' || input.type === 'radio';
				const target = tickable ? (element.closest('label') ?? element) : element;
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
