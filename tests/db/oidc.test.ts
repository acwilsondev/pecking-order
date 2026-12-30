import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetProvider } from '#lib/server/auth/oidc.ts';
import { createUser, setDisabled } from '#lib/server/auth/users.ts';
import { closeDb, getDb } from '#lib/server/db/app.ts';
import { sessions, users } from '#lib/server/db/schema.ts';
import { GET as callback } from '../../src/routes/auth/callback/+server';
import { GET as login } from '../../src/routes/auth/login/+server';
import { fakeEvent, outcome } from '../support/event';
import { CLIENT, startProvider, type Person } from '../support/oidc';
import { freePort } from '../support/pg-server';
import { testDb } from '../support/pg';

let database: Awaited<ReturnType<typeof testDb>>;
let provider: Awaited<ReturnType<typeof startProvider>>;
const env = () => ({
	DATABASE_URL: database.url,
	OIDC_ISSUER: provider.issuer,
	OIDC_CLIENT_ID: CLIENT.id,
	OIDC_CLIENT_SECRET: CLIENT.secret,
	ORIGIN: 'http://rank.example.com'
});

beforeAll(async () => {
	database = await testDb();
	provider = await startProvider();
});
afterAll(async () => {
	for (const key of Object.keys(env())) delete process.env[key];
	await closeDb();
	await database.close();
	await provider.close();
});
beforeEach(async () => {
	Object.assign(process.env, env());
	resetProvider();
	await database.db.delete(users);
});

const call = (fn: unknown, event: unknown) => outcome(() => (fn as (e: unknown) => unknown)(event));

async function begin() {
	const event = fakeEvent('/auth/login');
	const result = await call(login, event);
	expect(result.status).toBe(303);
	return { to: result.location!, cookies: Object.fromEntries(event.jar) };
}

async function finish(back: URL, cookies: Record<string, string>) {
	const event = fakeEvent(back.pathname + back.search, { cookies });
	const result = await call(callback, event);
	return { result, session: event.jar.get('session') };
}

async function signIn(person: Person) {
	const { to, cookies } = await begin();
	return finish(provider.approve(to, person), cookies);
}

const everyone = () => getDb().select().from(users);
const sam = { sub: 'subject-1', preferred_username: 'sam', name: 'Sam Example' };

describe('single sign-on', () => {
	it('asks for the profile, email and groups with PKCE, state and nonce', async () => {
		const { to } = await begin();
		const asked = new URL(to).searchParams;
		expect(asked.get('scope')).toBe('openid profile email groups');
		expect(asked.get('redirect_uri')).toBe('http://rank.example.com/auth/callback');
		expect(asked.get('code_challenge_method')).toBe('S256');
		expect(asked.get('state')).toBeTruthy();
		expect(asked.get('nonce')).toBeTruthy();
	});

	it('creates a user on first sign-in and reuses it by subject', async () => {
		const first = await signIn(sam);
		expect(first.result).toMatchObject({ status: 303, location: '/' });
		expect(first.session).toBeTruthy();

		await signIn({ ...sam, preferred_username: 'renamed', name: 'Sam Renamed' });

		expect(await everyone()).toMatchObject([
			{ username: 'sam', displayName: 'Sam Renamed', oidcSubject: 'subject-1', isAdmin: false }
		]);
		expect(await getDb().select().from(sessions)).toHaveLength(2);
	});

	it('gives and takes the admin role with the group, read from userinfo', async () => {
		await signIn({ ...sam, groups: ['family', 'admins'] });
		expect((await everyone())[0]!.isAdmin).toBe(true);

		await signIn({ ...sam, groups: ['family'] });
		expect((await everyone())[0]!.isAdmin).toBe(false);
	});

	it('never links to a password account with the same username', async () => {
		const local = await createUser(getDb(), { username: 'sam', password: 'a long password' });

		await signIn(sam);
		await signIn({ sub: 'subject-2', preferred_username: 'Sam' });

		const rows = await everyone();
		expect(rows.map((u) => u.username).sort()).toEqual(['sam', 'sam-2', 'sam-3']);
		expect(rows.find((u) => u.id === local.id)?.oidcSubject).toBeNull();
	});

	it.each(['state', 'nonce'])('refuses a wrong %s', async (what) => {
		const { to, cookies } = await begin();
		let back: URL;
		if (what === 'state') {
			back = provider.approve(to, sam);
			back.searchParams.set('state', 'forged');
		} else {
			const forged = new URL(to);
			forged.searchParams.set('nonce', 'forged');
			back = provider.approve(forged.toString(), sam);
		}

		const { result, session } = await finish(back, cookies);

		expect(result).toMatchObject({ status: 303, location: '/login?failed' });
		expect(session).toBeUndefined();
		expect(await everyone()).toEqual([]);
	});

	it('refuses a callback this browser did not start', async () => {
		const { to } = await begin();
		const { result } = await finish(provider.approve(to, sam), {});
		expect(result).toMatchObject({ location: '/login?failed' });
	});

	it('refuses a disabled user', async () => {
		await signIn(sam);
		const [user] = await getDb().select().from(users).where(eq(users.oidcSubject, sam.sub));
		await setDisabled(getDb(), user!.id, true);

		const { result, session } = await signIn(sam);

		expect(result).toMatchObject({ location: '/login?failed' });
		expect(session).toBeUndefined();
	});

	it('works once the provider is back after being down', async () => {
		process.env.OIDC_ISSUER = `http://127.0.0.1:${await freePort()}`;
		expect(await call(login, fakeEvent('/auth/login'))).toMatchObject({
			location: '/login?failed'
		});

		process.env.OIDC_ISSUER = provider.issuer;
		expect((await signIn(sam)).result).toMatchObject({ location: '/' });
	});
});
