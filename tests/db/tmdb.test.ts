import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getConnection, removeApiKey, saveApiKey, withTmdb } from '#lib/server/connections.ts';
import type { Db } from '#lib/server/db/index.ts';
import { createTmdb, TmdbError } from '#lib/server/tmdb.ts';
import { testDb } from '../support/pg';
import { FAKE_KEY, FAKE_TOKEN, startFakeTmdb, type FakeTmdb } from '../support/tmdb';

let tmdb: FakeTmdb;
beforeAll(async () => {
	tmdb = await startFakeTmdb();
});
afterAll(() => tmdb.close());
beforeEach(() => {
	tmdb.mode = 'ok';
	tmdb.retryAfter = undefined;
	tmdb.requests.length = 0;
});

const client = (options: Partial<Parameters<typeof createTmdb>[0]> = {}) =>
	createTmdb({ baseUrl: tmdb.url, key: FAKE_KEY, pause: { until: 0 }, ...options });

const problem = (promise: Promise<unknown>) =>
	promise.then(
		() => 'none',
		(error: unknown) => (error instanceof TmdbError ? error.problem : error)
	);

/** A client whose TMDB answers every request with this body. */
const saying = (body: unknown) =>
	createTmdb({
		key: FAKE_KEY,
		pause: { until: 0 },
		fetch: async () => new Response(JSON.stringify(body))
	});

describe('searching TMDB', () => {
	it('asks for English titles without adult films', async () => {
		await client().search('sand');

		expect(tmdb.requests).toMatchObject([
			{
				path: '/3/search/movie',
				query: { query: 'sand', include_adult: 'false', language: 'en-US', api_key: FAKE_KEY }
			}
		]);
	});

	it('gives title, year and poster, and the original title when it differs', async () => {
		expect(await client().search('sand')).toEqual([
			{
				tmdbId: 101,
				title: 'Sand Planet',
				originalTitle: null,
				year: 2021,
				posterPath: '/sand2021.jpg'
			},
			{
				tmdbId: 102,
				title: 'Sand Planet: Part Two',
				originalTitle: null,
				year: 2024,
				posterPath: '/sandtwo.jpg'
			},
			{
				tmdbId: 103,
				title: 'Sand Planet',
				originalTitle: null,
				year: 1984,
				posterPath: '/sand1984.jpg'
			}
		]);
		expect(await client().search('quiet')).toEqual([
			{
				tmdbId: 104,
				title: 'The Quiet Harbor',
				originalTitle: 'Le Port Tranquille',
				year: null,
				posterPath: null
			}
		]);
	});

	it('gives 8 films at most', async () => {
		const results = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, title: `Film ${i}` }));
		expect(await saying({ results }).search('film')).toHaveLength(8);
	});

	it('drops what it cannot use: adult films, bad entries and odd poster paths', async () => {
		const results = [
			{ id: 1, title: 'Adult', adult: true },
			{ id: -2, title: 'Bad id' },
			{ id: 3 },
			{ id: 4, title: '  ' },
			null,
			{ id: 5, title: 'Kept\u0000', poster_path: '/../../etc', release_date: 'soon' },
			{ id: 6, title: 'Also kept', poster_path: 'https://elsewhere.example/x.jpg' }
		];
		expect(await saying({ results }).search('x')).toEqual([
			{ tmdbId: 5, title: 'Kept', originalTitle: null, year: null, posterPath: null },
			{ tmdbId: 6, title: 'Also kept', originalTitle: null, year: null, posterPath: null }
		]);
		expect(await problem(saying({ nothing: true }).search('x'))).toBe('unavailable');
	});
});

describe('one film', () => {
	it('adds its directors, joined by commas', async () => {
		expect(await client({ key: FAKE_TOKEN }).film(103)).toMatchObject({
			tmdbId: 103,
			title: 'Sand Planet',
			year: 1984,
			director: 'Bo Finch, Cy Wren'
		});
		expect(tmdb.requests[0]).toMatchObject({
			path: '/3/movie/103',
			query: { append_to_response: 'credits', language: 'en-US' },
			authorization: `Bearer ${FAKE_TOKEN}`
		});
		expect(await client().film(104)).toMatchObject({
			year: null,
			director: null,
			posterPath: null
		});
		expect(await saying({ id: 9, title: 'No credits' }).film(9)).toMatchObject({ director: null });
	});

	it('is not found when TMDB has none, and no request is made for a bad id', async () => {
		expect(await problem(client().film(999))).toBe('not-found');
		for (const id of [0, -1, 1.5, NaN]) {
			expect(await problem(client().film(id))).toBe('not-found');
		}
		expect(tmdb.requests).toHaveLength(1);
	});
});

describe('failures', () => {
	it.each([
		['refused', 'refused'],
		['busy', 'busy'],
		['down', 'unavailable'],
		['broken', 'unavailable'],
		['blocked', 'unavailable'],
		['forbidden-key', 'refused']
	] as const)('when TMDB is %s: %s', async (mode, expected) => {
		tmdb.mode = mode;
		expect(await problem(client().search('sand'))).toBe(expected);
	});

	it('gives up on a slow answer', async () => {
		tmdb.mode = 'slow';
		expect(await problem(client({ timeoutMs: 100 }).search('sand'))).toBe('unavailable');
	});

	it('can be stopped from outside', async () => {
		tmdb.mode = 'slow';
		const stop = new AbortController();
		const asked = problem(client({ signal: stop.signal }).search('sand'));
		stop.abort();
		expect(await asked).toBe('unavailable');
	});

	it.each([
		['30', 30_000],
		[new Date(1_000_000 + 60_000).toUTCString(), 60_000]
	])('waits as long as Retry-After says: %s', async (retryAfter, wait) => {
		let now = 1_000_000;
		const pause = { until: 0 };
		const asking = client({ pause, now: () => now });
		tmdb.mode = 'busy';
		tmdb.retryAfter = retryAfter;
		expect(await problem(asking.search('sand'))).toBe('busy');
		tmdb.mode = 'ok';

		now += wait - 1;
		expect(await problem(asking.search('sand'))).toBe('busy');
		expect(tmdb.requests).toHaveLength(1);
		now += 1;
		expect(await problem(asking.search('sand'))).toBe('none');
	});

	it('never carries the key', async () => {
		for (const mode of ['refused', 'down', 'broken'] as const) {
			tmdb.mode = mode;
			const error = await client()
				.search('sand')
				.catch((e: unknown) => e as Error);
			expect(`${(error as Error).stack} ${JSON.stringify(error)}`).not.toContain(FAKE_KEY);
			expect((error as Error).cause).toBeUndefined();
		}
	});
});

describe('using the saved key', () => {
	let database: Awaited<ReturnType<typeof testDb>>;
	let db: Db;
	beforeAll(async () => {
		database = await testDb();
		db = database.db;
		vi.stubEnv('TMDB_TEST_BASE_URL', tmdb.url);
	});
	afterAll(async () => {
		vi.unstubAllEnvs();
		await database.close();
	});

	const status = async () => (await getConnection(db))?.status;
	const search = () => problem(withTmdb(db, (t) => t.search('sand')));

	it('does nothing without one', async () => {
		await removeApiKey(db);
		expect(await withTmdb(db, (t) => t.search('sand'))).toBeNull();
		expect(tmdb.requests).toEqual([]);
	});

	it('notes on the connection how TMDB answered', async () => {
		await saveApiKey(db, FAKE_KEY);
		tmdb.mode = 'refused';
		expect(await search()).toBe('refused');
		expect(await status()).toBe('refused');
		tmdb.mode = 'blocked';
		expect(await search()).toBe('unavailable');
		expect(await status()).toBe('unreachable');
		tmdb.mode = 'down';
		expect(await search()).toBe('unavailable');
		expect(await status()).toBe('unreachable');
		tmdb.mode = 'ok';
		expect(await search()).toBe('none');
		expect(await status()).toBe('ok');
		// A film that is gone says nothing about the connection.
		expect(await problem(withTmdb(db, (t) => t.film(999)))).toBe('not-found');
		expect(await status()).toBe('ok');
	});
});
