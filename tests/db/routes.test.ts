import { globSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSession } from '#lib/server/auth/session.ts';
import { closeDb, getDb } from '#lib/server/db/app.ts';
import type { User } from '#lib/server/db/schema.ts';
import { handle } from '../../src/hooks.server';
import { fakeEvent, outcome } from '../support/event';
import { makeUser } from '../support/factories';
import { testDb } from '../support/pg';

const PUBLIC = /^\/(login|setup|healthz|auth\/.+)$/;

// Asked by a script: a 401 instead of the sign-in page.
const SCRIPTED = /^\/t\/x\/suggest(\/|$)/;

const routes = [
	...new Set(
		globSync('**/+{page.svelte,page.server.ts,server.ts}', { cwd: 'src/routes' }).map((file) => {
			const dir = file.replaceAll('\\', '/').split('/').slice(0, -1);
			const path = dir.filter((part) => !part.startsWith('('));
			return '/' + path.map((part) => (part.startsWith('[') ? 'x' : part)).join('/');
		})
	)
].sort();

const modules = import.meta.glob<Record<string, unknown>>(
	'../../src/routes/admin/**/+{page,layout,}{.server,server}.ts'
);

let database: Awaited<ReturnType<typeof testDb>>;
let member: User;
let token: string;

beforeAll(async () => {
	database = await testDb();
	process.env.DATABASE_URL = database.url;
	member = await makeUser(database.db);
	token = (await createSession(getDb(), member.id)).token;
});
afterAll(async () => {
	await closeDb();
	await database.close();
});

function request(path: string, cookies: Record<string, string> = {}) {
	const event = fakeEvent(path, { cookies });
	return outcome(() =>
		(handle as (input: unknown) => Promise<Response>)({
			event,
			resolve: () => new Response('ran')
		})
	);
}

describe('routes', () => {
	it('found the app’s routes', () => {
		expect(routes).toContain('/');
		expect(routes).toContain('/admin/users');
		expect(Object.keys(modules).length).toBeGreaterThan(0);
	});

	it.each(routes)('%s needs a session unless it is public', async (path) => {
		const result = await request(path);
		if (PUBLIC.test(path)) expect(result.status).toBe(200);
		else if (SCRIPTED.test(path)) expect((result.data as Response).status).toBe(401);
		else expect(result).toMatchObject({ status: 303, location: '/login' });
	});

	it.each(routes.filter((r) => r.startsWith('/admin')))('%s refuses a member', async (path) => {
		expect((await request(path, { session: token })).status).toBe(403);
	});

	// The hook is not the only lock: each load and action checks for itself.
	it('has every admin load and action refuse a member', async () => {
		for (const [file, load] of Object.entries(modules)) {
			const module = await load();
			const handlers = [
				...['load', 'GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((key) => [key, module[key]]),
				...Object.entries(module.actions ?? {})
			].filter(([, fn]) => typeof fn === 'function') as [string, (e: unknown) => unknown][];

			expect(handlers.length, file).toBeGreaterThan(0);
			for (const [name, fn] of handlers) {
				const event = fakeEvent('/admin', { user: member, form: {} });
				expect(await outcome(() => fn(event)), `${file} ${name}`).toMatchObject({ status: 403 });
			}
		}
	});
});
