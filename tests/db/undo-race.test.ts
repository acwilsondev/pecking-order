/**
 * Writes that begin while the Connections undo is under way. They read the topic before the undo
 * commits, then wait for it, and must go by the topic as it is afterwards.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '#lib/server/db/index.ts';
import { connections, items, type User } from '#lib/server/db/schema.ts';
import { InputError } from '#lib/server/errors.ts';
import { addFromSource, linkItem } from '#lib/server/sourced.ts';
import { createItem, updateItem } from '#lib/server/items.ts';
import { saveTopic, undoTmdb, useTmdb } from '#lib/server/topics.ts';
import { makeUser } from '../support/factories';
import { testDb } from '../support/pg';
import { FAKE_KEY, startFakeTmdb, type FakeTmdb } from '../support/tmdb';

let database: Awaited<ReturnType<typeof testDb>>;
let tmdb: FakeTmdb;
let db: Db;
let user: User;
let topics = 0;

beforeAll(async () => {
	database = await testDb();
	db = database.db;
	tmdb = await startFakeTmdb();
	vi.stubEnv('TMDB_TEST_BASE_URL', tmdb.url);
	user = await makeUser(db);
	await db.insert(connections).values({ provider: 'tmdb', apiKey: FAKE_KEY, status: 'ok' });
});
afterAll(async () => {
	vi.unstubAllEnvs();
	await database.close();
	await tmdb.close();
});
beforeEach(() => db.delete(items));

async function add(topicId: string, name: string, fields: Record<string, string> = {}) {
	const made = await createItem(db, user.id, { topicId, name, fields, confirmedNew: true });
	if (made.kind !== 'created') throw new Error('not created');
	return made.item;
}

/** Whether some query is waiting for another transaction. */
async function blocked(): Promise<boolean> {
	const [row] = await db.execute(sql`select count(*)::int as waiting from pg_stat_activity
		where datname = current_database() and wait_event_type = 'Lock'`);
	return Number(row!.waiting) > 0;
}

/**
 * A topic with TMDB just turned on and an item in it. `during` runs `write` once the undo has done
 * its work and before it commits, and reports how the write went.
 */
async function setup() {
	const topic = await saveTopic(db, {
		name: `Raced ${++topics}`,
		icon: '🎬',
		doneLabel: 'Seen',
		wantLabel: 'Watchlist',
		fields: []
	});
	const item = await add(topic.id, 'Sand Planet');
	const { undo } = await useTmdb(db, topic.id);

	async function during(write: () => Promise<unknown>) {
		let outcome: Promise<PromiseSettledResult<unknown>[]>;
		await db.transaction(async (tx) => {
			await undoTmdb(tx, topic.id, undo!);
			outcome = Promise.allSettled([write()]);
			await expect.poll(blocked).toBe(true);
		});
		return (await outcome!)[0]!;
	}
	const stored = () => db.select().from(items).orderBy(items.createdAt);
	return { topic, item, during, stored };
}

describe('a write that runs into the Connections undo', () => {
	it('keeps no value for an edited field the undo has removed', async () => {
		const { item, during, stored } = await setup();

		const result = await during(() =>
			updateItem(db, item.id, { name: 'Renamed', fields: { year: '1999' } })
		);

		expect(result.status).toBe('fulfilled');
		// `toEqual`, as an empty object would otherwise match any fields at all.
		expect((await stored()).map((i) => [i.name, i.fields])).toEqual([['Renamed', {}]]);
	});

	it('keeps none for a new item either', async () => {
		const { topic, during, stored } = await setup();

		await during(() => add(topic.id, 'Another', { director: 'Somebody' }));

		expect((await stored()).map((i) => i.fields)).toEqual([{}, {}]);
	});

	it('does not link a film', async () => {
		const { item, during, stored } = await setup();

		const result = await during(() => linkItem(db, item.id, 101));

		expect(result).toMatchObject({ status: 'rejected', reason: expect.any(InputError) });
		expect((await stored()).map((i) => [i.source, i.fields])).toEqual([[null, {}]]);
	});

	it('does not add one', async () => {
		const { topic, during, stored } = await setup();

		const result = await during(() => addFromSource(db, user.id, topic.id, 102));

		expect(result).toMatchObject({ status: 'rejected', reason: expect.any(InputError) });
		expect(await stored()).toHaveLength(1);
	});
});
