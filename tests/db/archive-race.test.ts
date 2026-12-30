import { eq } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '#lib/server/db/index.ts';
import { items, rankings, topics, wants, type Item, type User } from '#lib/server/db/schema.ts';
import { InputError } from '#lib/server/errors.ts';
import { createItem, deleteItem, updateItem } from '#lib/server/items.ts';
import { removeRanking, saveRanking, updateRankingDetails } from '#lib/server/rankings.ts';
import { addWant, removeWant } from '#lib/server/wants.ts';
import { makeUser, starterTopic } from '../support/factories';
import { testDb } from '../support/pg';

let database: Awaited<ReturnType<typeof testDb>>;
let db: Db;
let user: User;
let topicId: string;
let ranked: Item;
let wanted: Item;

beforeAll(async () => {
	database = await testDb();
	db = database.db;
	user = await makeUser(db, { isAdmin: true });
	topicId = (await starterTopic(db, 'restaurants')).id;
	const add = async (name: string) => {
		const result = await createItem(db, user.id, {
			topicId,
			name,
			fields: {},
			confirmedNew: true
		});
		if (result.kind !== 'created') throw new Error('not created');
		return result.item;
	};
	ranked = await add('Ranked');
	wanted = await add('Wanted');
	await saveRanking(db, user.id, { itemId: ranked.id, bucket: 'liked', answers: [] });
	await addWant(db, user.id, wanted.id);
});
afterAll(() => database.close());

const state = async () => ({
	items: await db.select().from(items).orderBy(items.name),
	rankings: await db.select().from(rankings),
	wants: await db.select().from(wants)
});

/**
 * Starts `change` while an archive of the topic is written but not yet committed, so the check
 * made before the change's own transaction still sees an open topic.
 */
async function whileArchiving(change: () => Promise<unknown>) {
	const sql = postgres(database.url, { max: 1 });
	const connection = await sql.reserve();
	try {
		await connection`begin`;
		await connection`update topics set archived = true where id = ${topicId}`;
		const outcome = change().then(
			() => 'it went through',
			(error: unknown) => error
		);
		await new Promise((resolve) => setTimeout(resolve, 300));
		await connection`commit`;
		return await outcome;
	} finally {
		connection.release();
		await sql.end();
	}
}

describe('a change waiting while its topic is archived', () => {
	it.each([
		[
			'saving a ranking',
			() => saveRanking(db, user.id, { itemId: wanted.id, bucket: 'fine', answers: [] })
		],
		['removing a ranking', () => removeRanking(db, user.id, ranked.id)],
		[
			'editing a note',
			() => updateRankingDetails(db, user.id, ranked.id, { note: 'late', doneOn: null })
		],
		['saving for later', () => addWant(db, user.id, ranked.id)],
		['dropping a saved item', () => removeWant(db, user.id, wanted.id)],
		[
			'adding an item',
			() => createItem(db, user.id, { topicId, name: 'Late', fields: {}, confirmedNew: true })
		],
		['editing an item', () => updateItem(db, ranked.id, { name: 'Renamed', fields: {} })],
		['deleting an item', () => deleteItem(db, user, wanted.id)]
	])('refuses %s', async (_, change) => {
		await db.update(topics).set({ archived: false }).where(eq(topics.id, topicId));
		const before = await state();

		expect(await whileArchiving(change)).toBeInstanceOf(InputError);
		expect(await state()).toEqual(before);
	});
});
