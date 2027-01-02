import postgres from 'postgres';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getConnection, removeApiKey, saveApiKey } from '#lib/server/connections.ts';
import type { Db } from '#lib/server/db/index.ts';
import {
	items,
	rankings,
	topics,
	type Item,
	type Topic,
	type User
} from '#lib/server/db/schema.ts';
import { addFromSource, refreshFilms } from '#lib/server/sourced.ts';
import { REFRESH_LOCK, refreshDueFilms, startRefreshJob } from '#lib/server/refresh-job.ts';
import { saveRanking } from '#lib/server/rankings.ts';
import { saveTopic } from '#lib/server/topics.ts';
import { createTmdb } from '#lib/server/tmdb.ts';
import { makeUser, starterTopic } from '../support/factories';
import { testDb } from '../support/pg';
import { FAKE_KEY, FILMS, startFakeTmdb, type FakeTmdb } from '../support/tmdb';

let database: Awaited<ReturnType<typeof testDb>>;
let db: Db;
let tmdb: FakeTmdb;
let user: User;
let movies: Topic;

const NOW = new Date('2027-06-01T12:00:00Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
const client = () => createTmdb({ baseUrl: tmdb.url, key: FAKE_KEY, pause: { until: 0 } });

beforeAll(async () => {
	database = await testDb();
	db = database.db;
	tmdb = await startFakeTmdb();
	vi.stubEnv('TMDB_TEST_BASE_URL', tmdb.url);
	user = await makeUser(db);
	await saveApiKey(db, FAKE_KEY);
	const starter = await starterTopic(db, 'movies');
	movies = await saveTopic(db, { ...starter, source: 'tmdb' }, starter.id);
});
afterAll(async () => {
	vi.unstubAllEnvs();
	await database.close();
	await tmdb.close();
});
beforeEach(async () => {
	tmdb.mode = 'ok';
	tmdb.films = structuredClone(FILMS);
	tmdb.failing.clear();
	await saveApiKey(db, FAKE_KEY);
	await db.delete(items);
	tmdb.requests.length = 0;
});

/** A film added from TMDB, ranked with a note, and last refreshed `days` ago. */
async function aged(tmdbId: number, days: number): Promise<Item> {
	const result = await addFromSource(db, user.id, movies.id, tmdbId, { confirmedNew: true });
	if (result.kind !== 'created') throw new Error('not created');
	const { id } = result.item;
	await saveRanking(db, user.id, {
		itemId: id,
		bucket: 'disliked',
		answers: [],
		note: 'keep me'
	});
	const [item] = await db
		.update(items)
		.set({ name: 'My name', refreshedAt: daysAgo(days) })
		.where(eq(items.id, id))
		.returning();
	tmdb.requests.length = 0;
	return item!;
}

const stored = async (item: Item) =>
	(await db.select().from(items).where(eq(items.id, item.id)))[0]!;

const cleared = {
	name: 'My name',
	source: null,
	sourceId: null,
	posterPath: null,
	originalTitle: null,
	refreshedAt: null,
	fields: {}
};

describe('refreshing films', () => {
	it('leaves one of 149 days alone', async () => {
		const item = await aged(101, 149);
		await refreshFilms(db, client(), NOW);
		expect(tmdb.requests).toEqual([]);
		expect(await stored(item)).toEqual(item);
	});

	it('fetches one of 151 days again, keeping its name', async () => {
		const item = await aged(101, 151);
		tmdb.films[0] = { ...tmdb.films[0]!, poster_path: '/new.jpg', directors: ['Di Moss'] };

		await refreshFilms(db, client(), NOW);

		expect(await stored(item)).toMatchObject({
			name: 'My name',
			posterPath: '/new.jpg',
			fields: { year: 2021, director: 'Di Moss' },
			refreshedAt: NOW
		});
	});

	it.each([
		['there is no key', () => null],
		['TMDB is down', () => ((tmdb.mode = 'down'), client())],
		['TMDB refuses the key', () => ((tmdb.mode = 'refused'), client())]
	])('clears TMDB’s data after 175 days when %s', async (_, make) => {
		const old = await aged(101, 176);
		const young = await aged(102, 174);
		const [ranking] = await db.select().from(rankings).where(eq(rankings.itemId, old.id));

		await refreshFilms(db, make(), NOW);

		expect(await stored(old)).toMatchObject(cleared);
		expect(await stored(young)).toEqual(young);
		expect(await db.select().from(rankings).where(eq(rankings.itemId, old.id))).toEqual([ranking]);
	});

	it('clears a film the app was off for months about, even in an archived topic', async () => {
		const item = await aged(104, 400);
		await db.update(topics).set({ archived: true }).where(eq(topics.id, movies.id));
		await refreshFilms(db, null, NOW);
		await db.update(topics).set({ archived: false }).where(eq(topics.id, movies.id));
		expect(await stored(item)).toMatchObject(cleared);
	});

	it('refreshes rather than clears an old film when TMDB answers', async () => {
		const item = await aged(101, 300);
		await refreshFilms(db, client(), NOW);
		expect(await stored(item)).toMatchObject({ sourceId: '101', refreshedAt: NOW });
	});

	it('is not held up by one bad film, and keeps one TMDB no longer has until 175 days', async () => {
		const bad = await aged(101, 170);
		const gone = await aged(102, 160);
		const fine = await aged(103, 151);
		tmdb.failing.add(101);
		tmdb.films = tmdb.films.filter((f) => f.id !== 102);

		await refreshFilms(db, client(), NOW);

		expect(await stored(bad)).toEqual(bad);
		expect(await stored(gone)).toEqual(gone);
		expect(await stored(fine)).toMatchObject({ refreshedAt: NOW });
		await refreshFilms(db, client(), new Date(NOW.getTime() + 16 * 86_400_000));
		expect(await stored(gone)).toMatchObject(cleared);
	});

	it.each(['busy', 'refused'] as const)('stops asking when TMDB is %s', async (mode) => {
		await aged(101, 160);
		await aged(102, 155);
		tmdb.mode = mode;
		await refreshFilms(db, client(), NOW);
		expect(tmdb.requests).toHaveLength(1);
	});
});

describe('the daily job', () => {
	it('uses the saved key and notes a refusal on the connection', async () => {
		const item = await aged(101, 151);
		tmdb.mode = 'refused';
		await refreshDueFilms(db, NOW);
		expect((await getConnection(db))?.status).toBe('refused');
		expect(await stored(item)).toEqual(item);

		await removeApiKey(db);
		tmdb.requests.length = 0;
		await refreshDueFilms(db, new Date(NOW.getTime() + 30 * 86_400_000));
		expect(tmdb.requests).toEqual([]);
		expect(await stored(item)).toMatchObject(cleared);
	});

	it('does nothing while another instance is at it', async () => {
		const item = await aged(101, 176);
		const sql = postgres(database.url, { max: 1 });
		try {
			await sql`select pg_advisory_lock(${REFRESH_LOCK})`;
			await refreshDueFilms(db, NOW);
			expect(await stored(item)).toEqual(item);
			expect(tmdb.requests).toEqual([]);
		} finally {
			await sql.end();
		}
		await refreshDueFilms(db, NOW);
		expect(await stored(item)).toMatchObject({ refreshedAt: NOW });
	});

	it('runs shortly after it starts, and again after the interval', async () => {
		const item = await aged(101, 176);
		const job = startRefreshJob(db, { delayMs: 10, everyMs: 50 });
		try {
			// The real clock is well before the made-up one, so age it against today.
			const old = new Date(Date.now() - 151 * 86_400_000);
			await db.update(items).set({ refreshedAt: old }).where(eq(items.id, item.id));
			await expect
				.poll(async () => (await stored(item)).refreshedAt!.getTime())
				.toBeGreaterThan(old.getTime());
			await db.update(items).set({ refreshedAt: old }).where(eq(items.id, item.id));
			await expect
				.poll(async () => (await stored(item)).refreshedAt!.getTime())
				.toBeGreaterThan(old.getTime());
		} finally {
			await job.stop();
		}
	});

	it('stops at once, even while TMDB is not answering', async () => {
		const item = await aged(101, 151);
		await db
			.update(items)
			.set({ refreshedAt: new Date(Date.now() - 151 * 86_400_000) })
			.where(eq(items.id, item.id));
		tmdb.mode = 'slow';
		const job = startRefreshJob(db, { delayMs: 0 });
		await expect.poll(() => tmdb.requests.length).toBe(1);

		const started = Date.now();
		await job.stop();

		expect(Date.now() - started).toBeLessThan(2000);
		// Giving up says nothing about TMDB.
		expect((await getConnection(db))?.status).toBe('ok');
	});
});
