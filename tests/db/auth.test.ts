import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSession, endSession, validateSession } from '#lib/server/auth/session.ts';
import { verifyPassword } from '#lib/server/auth/password.ts';
import {
	changePassword,
	createUser,
	resetPassword,
	setAdmin,
	setDisabled,
	setupAdmin,
	signIn
} from '#lib/server/auth/users.ts';
import { closeDb, getDb } from '#lib/server/db/app.ts';
import { sessions, users } from '#lib/server/db/schema.ts';
import { InputError } from '#lib/server/errors.ts';
import { actions as loginActions } from '../../src/routes/login/+page.server';
import { actions as setupActions, load as setupLoad } from '../../src/routes/setup/+page.server';
import { handle } from '../../src/hooks.server';
import { fakeEvent, outcome } from '../support/event';
import { testDb } from '../support/pg';

let database: Awaited<ReturnType<typeof testDb>>;
const password = 'correct horse battery';

beforeAll(async () => {
	database = await testDb();
	process.env.DATABASE_URL = database.url;
});
afterAll(async () => {
	await closeDb();
	await database.close();
});
beforeEach(async () => {
	await database.db.delete(users);
	delete process.env.PASSWORD_LOGIN;
	delete process.env.ORIGIN;
});

// The route functions only touch what fakeEvent provides.
const call = (fn: unknown, event: unknown) => outcome(() => (fn as (e: unknown) => unknown)(event));

const admin = () => createUser(getDb(), { username: 'root', password, isAdmin: true });
const member = (username = 'sam') => createUser(getDb(), { username, password });

describe('setup', () => {
	const form = { username: 'First', displayName: 'First Admin', password };

	it('creates an admin, signed in, only while there are no users', async () => {
		const event = fakeEvent('/setup', { form });
		expect(await call(setupActions.default, event)).toMatchObject({ status: 303, location: '/' });
		expect(event.jar.get('session')).toBeTruthy();
		expect(await getDb().select().from(users)).toMatchObject([
			{ username: 'first', displayName: 'First Admin', isAdmin: true }
		]);

		const again = fakeEvent('/setup', { form: { ...form, username: 'second' } });
		expect(await call(setupActions.default, again)).toMatchObject({ location: '/login' });
		expect(await getDb().select().from(users)).toHaveLength(1);
	});

	it('creates one admin when two setups arrive at once', async () => {
		const results = await Promise.all([
			setupAdmin(getDb(), { username: 'one', password }),
			setupAdmin(getDb(), { username: 'two', password })
		]);
		expect(results.filter(Boolean)).toHaveLength(1);
		expect(await getDb().select().from(users)).toHaveLength(1);
	});

	it('is not there when password login is off', async () => {
		process.env.PASSWORD_LOGIN = 'false';
		process.env.OIDC_ISSUER = 'https://auth.example.com';
		process.env.OIDC_CLIENT_ID = 'id';
		process.env.OIDC_CLIENT_SECRET = 'placeholder';
		process.env.ORIGIN = 'https://rank.example.com';
		try {
			expect(await call(setupLoad, fakeEvent('/setup'))).toMatchObject({ status: 404 });
			expect(await call(setupActions.default, fakeEvent('/setup', { form }))).toMatchObject({
				status: 404
			});
			expect(await call(loginActions.default, fakeEvent('/login', { form }))).toMatchObject({
				status: 404
			});
		} finally {
			delete process.env.OIDC_ISSUER;
			delete process.env.OIDC_CLIENT_ID;
			delete process.env.OIDC_CLIENT_SECRET;
		}
	});
});

describe('passwords', () => {
	it('are stored as argon2 hashes and need 10 characters', async () => {
		const user = await member();
		expect(user.passwordHash).toMatch(/^\$argon2id\$/);
		expect(await verifyPassword(user.passwordHash!, password)).toBe(true);
		await expect(createUser(getDb(), { username: 'x', password: '123456789' })).rejects.toThrow(
			InputError
		);
		await expect(resetPassword(getDb(), user.id, 'short')).rejects.toThrow(InputError);
	});

	it('refuse a wrong password and an unknown user with the same message', async () => {
		await member();
		const attempt = (username: string) =>
			call(
				loginActions.default,
				fakeEvent('/login', { form: { username, password: 'nope-nope-1' } })
			);

		const wrong = await attempt('sam');
		const unknown = await attempt('nobody');

		expect(wrong.status).toBe(400);
		expect((wrong.data as { message: string }).message).toBe(
			(unknown.data as { message: string }).message
		);
	});

	it('refuse the 6th try after five failures for a username', async () => {
		await member('lee');
		for (let i = 0; i < 5; i++) {
			await expect(signIn(getDb(), 'lee', 'wrong-password')).rejects.toThrow(/don't match/);
		}
		await expect(signIn(getDb(), 'Lee ', password)).rejects.toThrow(/Too many/);
	});

	it('change only with the current one, and end other sessions', async () => {
		const user = await member('kim');
		const here = await createSession(getDb(), user.id);
		const elsewhere = await createSession(getDb(), user.id);

		await expect(
			changePassword(getDb(), user.id, 'not-the-one', 'another long one', here.token)
		).rejects.toThrow(InputError);
		await changePassword(getDb(), user.id, password, 'another long one', here.token);

		expect(await validateSession(getDb(), here.token)).not.toBeNull();
		expect(await validateSession(getDb(), elsewhere.token)).toBeNull();
		expect((await signIn(getDb(), 'kim', 'another long one')).id).toBe(user.id);
	});
});

describe('sessions', () => {
	it('store only a hash, and end', async () => {
		const user = await member();
		const { token } = await createSession(getDb(), user.id);
		const [row] = await getDb().select().from(sessions);
		expect(row!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
		expect(row!.tokenHash).not.toBe(token);

		expect((await validateSession(getDb(), token))?.id).toBe(user.id);
		await endSession(getDb(), token);
		expect(await validateSession(getDb(), token)).toBeNull();
	});

	it('last 30 days and renew when under 15 remain', async () => {
		const user = await member();
		const { token, expiresAt } = await createSession(getDb(), user.id);
		const days = (date: Date) => (date.getTime() - Date.now()) / 86_400_000;
		expect(days(expiresAt)).toBeCloseTo(30, 1);
		const expiry = async () => (await getDb().select().from(sessions))[0]!.expiresAt;
		const expireIn = (n: number) =>
			getDb()
				.update(sessions)
				.set({ expiresAt: new Date(Date.now() + n * 86_400_000) });

		await expireIn(16);
		await validateSession(getDb(), token);
		expect(days(await expiry())).toBeCloseTo(16, 1);

		await expireIn(14);
		await validateSession(getDb(), token);
		expect(days(await expiry())).toBeCloseTo(30, 1);

		await expireIn(-1);
		expect(await validateSession(getDb(), token)).toBeNull();
	});

	it('stop working for a disabled user', async () => {
		await admin();
		const user = await member();
		const { token } = await createSession(getDb(), user.id);

		// Directly, so the session row is still there to be refused.
		await getDb().update(users).set({ disabled: true }).where(eq(users.id, user.id));

		expect(await validateSession(getDb(), token)).toBeNull();
		await expect(signIn(getDb(), 'sam', password)).rejects.toThrow(/don't match/);
	});

	it('arrive as a locked-down cookie, secure over https', async () => {
		await member('cat');
		const form = { username: 'cat', password };

		const plain = fakeEvent('/login', { form });
		await call(loginActions.default, plain);
		expect(plain.options.get('session')).toMatchObject({
			httpOnly: true,
			sameSite: 'lax',
			secure: false,
			path: '/'
		});

		process.env.ORIGIN = 'https://rank.example.com';
		const secure = fakeEvent('/login', { form });
		await call(loginActions.default, secure);
		expect(secure.options.get('session')).toMatchObject({ secure: true });

		const event = fakeEvent('/', { cookies: { session: secure.jar.get('session')! } });
		const response = await (handle as (input: unknown) => Promise<Response>)({
			event,
			resolve: () => new Response('page')
		});
		expect(event.locals.user?.username).toBe('cat');
		expect(response.headers.get('cache-control')).toBe('private, no-store');
	});
});

describe('the last admin', () => {
	it('cannot be disabled or demoted', async () => {
		const only = await admin();
		await expect(setDisabled(getDb(), only.id, true)).rejects.toThrow(InputError);
		await expect(setAdmin(getDb(), only.id, false)).rejects.toThrow(InputError);

		const second = await createUser(getDb(), { username: 'two', password, isAdmin: true });
		await setDisabled(getDb(), second.id, true);
		await expect(setAdmin(getDb(), only.id, false)).rejects.toThrow(InputError);
	});

	it('survives two demotions at once', async () => {
		const first = await admin();
		const second = await createUser(getDb(), { username: 'two', password, isAdmin: true });

		await Promise.allSettled([
			setAdmin(getDb(), first.id, false),
			setDisabled(getDb(), second.id, true)
		]);

		const left = (await getDb().select().from(users)).filter((u) => u.isAdmin && !u.disabled);
		expect(left).toHaveLength(1);
	});

	it('refuses a username that is taken or odd', async () => {
		await member('sam');
		await expect(member(' SAM ')).rejects.toThrow(/taken/);
		await expect(member('has space')).rejects.toThrow(InputError);
		await expect(member('   ')).rejects.toThrow(InputError);
	});
});
