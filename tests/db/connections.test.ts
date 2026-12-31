import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getApiKey, getConnection, removeApiKey, saveApiKey } from '#lib/server/connections.ts';
import { closeDb, getDb } from '#lib/server/db/app.ts';
import { topics, type User } from '#lib/server/db/schema.ts';
import { getTopic, saveTopic, setTopicArchived, type TopicInput } from '#lib/server/topics.ts';
import * as page from '../../src/routes/admin/connections/+page.server';
import * as topicsPage from '../../src/routes/admin/topics/+page.server';
import { fakeEvent, outcome } from '../support/event';
import { makeUser, starterTopic } from '../support/factories';
import { testDb } from '../support/pg';
import { FAKE_KEY, FAKE_TOKEN, startFakeTmdb, type FakeTmdb } from '../support/tmdb';

let database: Awaited<ReturnType<typeof testDb>>;
let tmdb: FakeTmdb;
let admin: User;
let member: User;
const logs: string[] = [];

beforeAll(async () => {
	database = await testDb();
	tmdb = await startFakeTmdb();
	process.env.DATABASE_URL = database.url;
	vi.stubEnv('TMDB_TEST_BASE_URL', tmdb.url);
	admin = await makeUser(database.db, { isAdmin: true });
	member = await makeUser(database.db);
	for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
		vi.spyOn(console, level).mockImplementation((...args) => void logs.push(args.join(' ')));
	}
});
afterAll(async () => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	await closeDb();
	await database.close();
	await tmdb.close();
});
beforeEach(async () => {
	tmdb.mode = 'ok';
	tmdb.requests.length = 0;
	await removeApiKey(getDb());
});

const action = (name: 'save' | 'remove', form: Record<string, string>, user: User = admin) =>
	outcome(() =>
		(page.actions[name] as (e: unknown) => unknown)(fakeEvent('/admin/connections', { user, form }))
	);
const load = (user: User = admin) =>
	outcome(() => (page.load as (e: unknown) => unknown)(fakeEvent('/admin/connections', { user })));

describe('the TMDB key', () => {
	it('is checked with TMDB, then kept, and only its last four characters are told', async () => {
		await saveApiKey(getDb(), `  ${FAKE_KEY}  `);

		expect(tmdb.requests).toMatchObject([{ path: '/3/authentication' }]);
		expect(await getConnection(getDb())).toEqual({
			status: 'ok',
			lastFour: '4f2a',
			checkedAt: expect.any(Date)
		});
		expect(await getApiKey(getDb())).toBe(FAKE_KEY);
	});

	it('can be the read access token, sent as a header and not in the address', async () => {
		await saveApiKey(getDb(), FAKE_TOKEN);

		expect(tmdb.requests[0]).toMatchObject({
			authorization: `Bearer ${FAKE_TOKEN}`,
			query: {}
		});
		expect((await getConnection(getDb()))?.lastFour).toBe(FAKE_TOKEN.slice(-4));
	});

	it.each([
		['refused', 'refused'],
		['down', 'reached'],
		['busy', 'reached'],
		['broken', 'reached']
	] as const)('is not saved when TMDB is %s, and the old one stays', async (mode, said) => {
		await saveApiKey(getDb(), FAKE_KEY);
		tmdb.mode = mode;

		const result = await action('save', { key: FAKE_TOKEN });

		expect(result.status).toBe(400);
		expect(result.data).toMatchObject({ message: expect.stringContaining(said) });
		expect(JSON.stringify(result.data)).not.toContain(FAKE_TOKEN);
		expect(await getApiKey(getDb())).toBe(FAKE_KEY);
		expect((await getConnection(getDb()))?.status).toBe('ok');
	});

	it.each(['', 'short', 'two words and more words here', 'line\nbreak-line-break'])(
		'is refused unsent when it cannot be a key: %j',
		async (key) => {
			expect((await action('save', { key })).status).toBe(400);
			expect(tmdb.requests).toEqual([]);
		}
	);

	it('can be removed', async () => {
		await saveApiKey(getDb(), FAKE_KEY);
		expect((await action('remove', {})).status).toBe(200);
		expect(await getConnection(getDb())).toBeNull();
		expect(await getApiKey(getDb())).toBeNull();
	});

	it('is for admins only', async () => {
		expect((await load(member)).status).toBe(403);
		expect((await action('save', { key: FAKE_KEY }, member)).status).toBe(403);
		expect((await action('remove', {}, member)).status).toBe(403);
		expect(await getApiKey(getDb())).toBeNull();
		expect(tmdb.requests).toEqual([]);
	});

	it('appears in no page data and no log, whatever happens', async () => {
		for (const key of [FAKE_KEY, FAKE_TOKEN]) {
			const saved = await action('save', { key });
			const shown = await load();
			expect(JSON.stringify([saved, shown])).not.toContain(key);
			for (const mode of ['refused', 'down', 'broken'] as const) {
				tmdb.mode = mode;
				expect(JSON.stringify(await action('save', { key }))).not.toContain(key);
			}
			tmdb.mode = 'ok';
		}
		for (const key of [FAKE_KEY, FAKE_TOKEN]) expect(logs.join('\n')).not.toContain(key);
	});
});

describe('a topic’s source', () => {
	const input = (extra: Partial<TopicInput> = {}, fields: TopicInput['fields'] = []) => ({
		name: 'Films',
		icon: '🎞',
		doneLabel: 'Seen',
		wantLabel: 'To see',
		fields,
		...extra
	});

	it('cannot be turned on without a key', async () => {
		await expect(saveTopic(getDb(), input({ source: 'tmdb' }))).rejects.toThrow('Connections');
	});

	it('adds release year and director when turned on, and holds on to them', async () => {
		await saveApiKey(getDb(), FAKE_KEY);
		const movies = await starterTopic(database.db, 'movies');

		const on = await saveTopic(
			getDb(),
			input({ name: 'Movies', source: 'tmdb' }, movies.fields),
			movies.id
		);

		expect(on.source).toBe('tmdb');
		expect(on.fields).toEqual([
			{ key: 'year', label: 'Release year', type: 'number' },
			{ key: 'director', label: 'Director', type: 'text' }
		]);
		await expect(
			saveTopic(getDb(), input({ source: 'tmdb' }, [on.fields[0]!]), movies.id)
		).rejects.toThrow('Director');
		// Left as it is when the form says nothing about it.
		expect((await saveTopic(getDb(), input({}, on.fields), movies.id)).source).toBe('tmdb');
		// It stays on, and saveable, after the key is gone.
		await removeApiKey(getDb());
		expect((await saveTopic(getDb(), input({ source: 'tmdb' }, on.fields), movies.id)).source).toBe(
			'tmdb'
		);
		// Turned off, the fields are like any others.
		const off = await saveTopic(getDb(), input({ source: null }), movies.id);
		expect(off).toMatchObject({ source: null, fields: [] });
	});

	it('is refused when the two fields would pass eight', async () => {
		await saveApiKey(getDb(), FAKE_KEY);
		const seven = Array.from({ length: 7 }, (_, i) => ({ label: `F${i}`, type: 'text' as const }));
		await expect(saveTopic(getDb(), input({ source: 'tmdb' }, seven))).rejects.toThrow('8');
	});

	it('can only be changed by an admin', async () => {
		await saveApiKey(getDb(), FAKE_KEY);
		const topic = await starterTopic(database.db, 'restaurants');
		const form = {
			id: topic.id,
			name: topic.name,
			icon: topic.icon,
			doneLabel: topic.doneLabel,
			wantLabel: topic.wantLabel,
			source: 'tmdb'
		};
		const save = (user: User) =>
			outcome(() =>
				(topicsPage.actions.save as (e: unknown) => unknown)(
					fakeEvent('/admin/topics', { user, form })
				)
			);

		expect((await save(member)).status).toBe(403);
		expect((await getTopic(getDb(), topic.id)).source).toBeNull();
		expect((await save(admin)).status).toBe(200);
		expect((await getTopic(getDb(), topic.id)).source).toBe('tmdb');
	});
});

describe('turning TMDB on from Connections', () => {
	beforeEach(async () => {
		await getDb().update(topics).set({ source: null, archived: false });
	});

	const use = (topic: string, user: User = admin) =>
		outcome(() =>
			(page.actions.use as (e: unknown) => unknown)(
				fakeEvent('/admin/connections', { user, form: { topic } })
			)
		);
	const offered = async () => {
		const { data } = await load();
		const { offers, used } = data as { offers: { name: string }[]; used: boolean };
		return { names: offers.map((t) => t.name), used };
	};
	const topic = (name: string, fields = 0) =>
		saveTopic(getDb(), {
			name,
			icon: '⭐',
			doneLabel: 'Done',
			wantLabel: 'Want',
			fields: Array.from({ length: fields }, (_, i) => ({ label: `F${i}`, type: 'text' }))
		});

	it('offers nothing until a key is saved', async () => {
		expect((await offered()).names).toEqual([]);
	});

	it('offers each open topic without a source, and says whether any uses it', async () => {
		const shut = await topic('Shut');
		await setTopicArchived(getDb(), shut.id, true);
		await saveApiKey(getDb(), FAKE_KEY);
		const movies = await starterTopic(database.db, 'movies');
		const before = await offered();
		expect(before.used).toBe(false);
		expect(before.names).toContain(movies.name);
		expect(before.names).toContain('Restaurants');
		expect(before.names).not.toContain('Shut');

		expect(await use(movies.id)).toMatchObject({
			status: 200,
			data: { done: `${movies.name} now searches TMDB.` }
		});

		const on = await getTopic(getDb(), movies.id);
		expect(on).toMatchObject({ source: 'tmdb', name: movies.name, doneLabel: movies.doneLabel });
		expect(on.fields.map((f) => f.key)).toEqual(['year', 'director']);
		const after = await offered();
		expect(after.used).toBe(true);
		expect(after.names).not.toContain(movies.name);
		expect(after.names).toContain('Restaurants');
	});

	it('does not count an archived topic as using it', async () => {
		await saveApiKey(getDb(), FAKE_KEY);
		const movies = await starterTopic(database.db, 'movies');
		await use(movies.id);
		await setTopicArchived(getDb(), movies.id, true);

		expect((await offered()).used).toBe(false);
	});

	it('makes the same checks as the topic form', async () => {
		const full = await topic('Full', 7);
		const shut = await topic('Closed');
		await setTopicArchived(getDb(), shut.id, true);
		expect(await use(full.id)).toMatchObject({
			status: 400,
			data: { message: 'Add a TMDB key under Admin → Connections first.' }
		});
		await saveApiKey(getDb(), FAKE_KEY);

		expect(await use(full.id)).toMatchObject({
			status: 400,
			data: { message: expect.stringContaining('8 at most') }
		});
		expect(await use(shut.id)).toMatchObject({
			status: 400,
			data: { message: expect.stringContaining('archived') }
		});
		expect((await use(full.id, member)).status).toBe(403);
		expect((await getTopic(getDb(), full.id)).source).toBeNull();
		expect((await getTopic(getDb(), shut.id)).source).toBeNull();
	});
});
