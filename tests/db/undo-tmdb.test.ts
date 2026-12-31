/** Taking back "Turn on for …" under Connections: only what that button added is removed. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '#lib/server/db/index.ts';
import { connections, items, type Item, type User } from '#lib/server/db/schema.ts';
import { createItem, deleteItem, updateItem } from '#lib/server/items.ts';
import { getTopic, saveTopic, setTopicArchived, undoTmdb, useTmdb } from '#lib/server/topics.ts';
import { makeUser } from '../support/factories';
import { testDb } from '../support/pg';

let database: Awaited<ReturnType<typeof testDb>>;
let db: Db;
let user: User;
let topics = 0;

beforeAll(async () => {
	database = await testDb();
	db = database.db;
	user = await makeUser(db);
	await db.insert(connections).values({ provider: 'tmdb', apiKey: 'made-up', status: 'ok' });
});
afterAll(() => database.close());

const topic = (fields: { label: string; type: 'text' | 'number' }[] = []) =>
	saveTopic(db, {
		name: `Films ${++topics}`,
		icon: '🎬',
		doneLabel: 'Seen',
		wantLabel: 'Watchlist',
		fields
	});

async function add(topicId: string, name: string, fields: Record<string, string> = {}) {
	const made = await createItem(db, user.id, { topicId, name, fields, confirmedNew: true });
	if (made.kind !== 'created') throw new Error('not created');
	return made.item;
}

const link = (item: Item, sourceId: string) =>
	db.update(items).set({ source: 'tmdb', sourceId }).where(eq(items.id, item.id));

const keys = async (id: string) => (await getTopic(db, id)).fields.map((f) => f.key);

describe('taking back turning TMDB on', () => {
	it('restores the source and removes only the fields it added', async () => {
		const made = await topic([{ label: 'Studio', type: 'text' }]);
		const old = await add(made.id, 'Alien', { studio: 'Brandywine' });
		const { undo } = await useTmdb(db, made.id);
		expect(undo?.added).toEqual(['year', 'director']);
		// Added since, with nothing in the new fields.
		await add(made.id, 'Brazil', { studio: 'Embassy' });

		await undoTmdb(db, made.id, undo!);

		const after = await getTopic(db, made.id);
		expect(after.source).toBeNull();
		expect(after.fields).toEqual([{ key: 'studio', label: 'Studio', type: 'text' }]);
		expect((await db.select().from(items).where(eq(items.id, old.id)))[0]).toEqual(old);
	});

	it('leaves the fields the topic already had', async () => {
		const made = await topic([{ label: 'Year', type: 'number' }]);
		const item = await add(made.id, 'Alien', { year: '1979' });
		const { undo } = await useTmdb(db, made.id);
		expect(undo?.added).toEqual(['director']);
		await updateItem(db, item.id, { name: 'Alien', fields: { year: '1980' } });

		await undoTmdb(db, made.id, undo!);

		expect(await keys(made.id)).toEqual(['year']);
	});

	const refusals: [string, (topicId: string, item: Item) => Promise<unknown>][] = [
		[
			'something was typed in a field it added',
			(_, item) => updateItem(db, item.id, { name: item.name, fields: { director: 'Scott' } })
		],
		['an item was added with such a value', (id) => add(id, 'Brazil', { year: '1985' })],
		['a film was linked', (_, item) => link(item, '348')],
		[
			'the added field was renamed',
			async (id) => {
				const now = await getTopic(db, id);
				await saveTopic(
					db,
					{
						...now,
						fields: now.fields.map((f) => (f.key === 'year' ? { ...f, label: 'Made in' } : f))
					},
					id
				);
			}
		]
	];
	for (const [when, since] of refusals) {
		it(`is refused, pointing to Topics, once ${when}`, async () => {
			const made = await topic();
			const item = await add(made.id, 'Alien');
			const { undo } = await useTmdb(db, made.id);
			await since(made.id, item);
			const before = await getTopic(db, made.id);

			await expect(undoTmdb(db, made.id, undo!)).rejects.toThrow(/Topics/);

			expect(await getTopic(db, made.id)).toEqual(before);
		});
	}

	it('is not put off by values that were there before, or by their removal', async () => {
		const made = await topic([
			{ label: 'Year', type: 'number' },
			{ label: 'Director', type: 'text' }
		]);
		const kept = await add(made.id, 'Alien', { year: '1979' });
		const dropped = await add(made.id, 'Brazil', { year: '1985' });
		const linked = await add(made.id, 'Clue');
		await link(linked, '15196');
		// The fields leave the topic; their values stay with the items.
		await saveTopic(db, { ...made, fields: [] }, made.id);
		const { undo } = await useTmdb(db, made.id);
		await deleteItem(db, { ...user, isAdmin: true }, dropped.id);

		await undoTmdb(db, made.id, undo!);

		expect(await keys(made.id)).toEqual([]);
		expect((await db.select().from(items).where(eq(items.id, kept.id)))[0]?.fields).toEqual({
			year: 1979
		});
	});

	it('offers nothing when TMDB was on already', async () => {
		const made = await topic();
		await useTmdb(db, made.id);

		expect((await useTmdb(db, made.id)).undo).toBeNull();
	});

	it('refuses what it could not have added, an archived topic, and a second go', async () => {
		const made = await topic([{ label: 'Studio', type: 'text' }]);
		const { undo } = await useTmdb(db, made.id);
		await expect(undoTmdb(db, made.id, { added: ['studio'], had: [] })).rejects.toThrow();
		await setTopicArchived(db, made.id, true);
		await expect(undoTmdb(db, made.id, undo!)).rejects.toThrow('archived');
		await setTopicArchived(db, made.id, false);
		await undoTmdb(db, made.id, undo!);
		await expect(undoTmdb(db, made.id, undo!)).rejects.toThrow('already off');
		expect(await keys(made.id)).toEqual(['studio']);
	});
});
