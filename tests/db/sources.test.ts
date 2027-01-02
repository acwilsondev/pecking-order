import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '#lib/server/db/index.ts';
import { items } from '#lib/server/db/schema.ts';
import { InputError } from '#lib/server/errors.ts';
import { linkedIds, linkItem, refreshFilms } from '#lib/server/sourced.ts';
import { saveTopic } from '#lib/server/topics.ts';
import { makeUser } from '../support/factories.ts';
import { testDb } from '../support/pg.ts';

let database: Awaited<ReturnType<typeof testDb>>;
let db: Db;
// A database each, so the tests can share a topic name.
beforeEach(async () => {
	await database?.close();
	database = await testDb();
	db = database.db;
});
afterAll(() => database.close());

async function books() {
	const user = await makeUser(db);
	const topic = await saveTopic(db, {
		name: 'Books',
		icon: '📚',
		doneLabel: 'Read',
		wantLabel: 'To read',
		fields: [],
		source: 'openlibrary'
	});
	const [item] = await db
		.insert(items)
		.values({
			topicId: topic.id,
			name: 'Dune',
			nameKey: 'dune',
			createdBy: user.id,
			source: 'openlibrary',
			sourceId: 'OL893414W',
			posterPath: '11481354',
			refreshedAt: new Date('2020-01-01')
		})
		.returning();
	return { topic, item: item! };
}

describe('a second source', () => {
	it('adds its own fields with no key', async () => {
		const { topic } = await books();
		expect(topic.fields.map((f) => f.key)).toEqual(['author', 'year']);
	});

	it('counts only its own ids as taken', async () => {
		const { topic } = await books();
		expect([...(await linkedIds(db, topic.id, 'openlibrary'))]).toEqual(['OL893414W']);
		expect((await linkedIds(db, topic.id, 'tmdb')).size).toBe(0);
	});

	it('is never refreshed or cleared as a film', async () => {
		const { item } = await books();
		await refreshFilms(db, null, new Date('2030-01-01'));
		expect(await db.select().from(items)).toEqual([item]);
	});

	it('refuses to link an item that another source holds', async () => {
		const { topic, item } = await books();
		await db.update(items).set({ source: 'tmdb', sourceId: '101' });
		await expect(linkItem(db, item.id, 'OL893414W')).rejects.toThrow(InputError);
		await expect(linkItem(db, item.id, 'OL893414W')).rejects.toThrow('linked to a film');
		expect(topic.source).toBe('openlibrary');
	});
});
