/** When somebody else ranked a thing is theirs: it stays out of what a page sends the browser. */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, getDb } from '#lib/server/db/app.ts';
import { rankings, type Item, type User } from '#lib/server/db/schema.ts';
import { createItem } from '#lib/server/items.ts';
import { saveRanking } from '#lib/server/rankings.ts';
import { load as itemPage } from '../../src/routes/t/[slug]/item/[id]/+page.server';
import { load as topicPage } from '../../src/routes/t/[slug]/+page.server';
import { fakeEvent } from '../support/event';
import { makeUser, starterTopic } from '../support/factories';
import { testDb } from '../support/pg';

let database: Awaited<ReturnType<typeof testDb>>;
let me: User;
let other: User;
let item: Item;

beforeAll(async () => {
	database = await testDb();
	process.env.DATABASE_URL = database.url;
	const db = getDb();
	me = await makeUser(db);
	other = await makeUser(db);
	const topic = await starterTopic(db, 'restaurants');
	const made = await createItem(db, me.id, {
		topicId: topic.id,
		name: 'Shared',
		fields: {},
		confirmedNew: true
	});
	if (made.kind !== 'created') throw new Error('not created');
	item = made.item;
	for (const user of [me, other]) {
		await saveRanking(db, user.id, { itemId: item.id, bucket: 'liked', answers: [] });
	}
	await db.update(rankings).set({ rankedAt: sql`'2011-01-01'` });
});
afterAll(async () => {
	await closeDb();
	await database.close();
});

/** Every `rankedAt` anywhere in the data, with the path to it. */
function rankedAtIn(data: unknown, path = ''): string[] {
	if (!data || typeof data !== 'object' || data instanceof Date) return [];
	return Object.entries(data).flatMap(([key, value]) =>
		key === 'rankedAt' ? [`${path}.${key}`] : rankedAtIn(value, `${path}.${key}`)
	);
}

function load(page: unknown, path: string, params: Record<string, string>) {
	const event = { ...fakeEvent(path, { user: me }), params };
	return (page as (event: unknown) => Promise<Record<string, unknown>>)(event);
}

describe('page data', () => {
	it('of Compare holds nobody else’s ranking date', async () => {
		const data = await load(topicPage, `/t/restaurants?tab=compare&with=${other.id}`, {
			slug: 'restaurants'
		});

		expect(data.theirs).toHaveLength(1);
		expect(data.shared).toHaveLength(1);
		expect(rankedAtIn(data)).toEqual([]);
	});

	it('of an item holds only your own', async () => {
		const data = await load(itemPage, `/t/restaurants/item/${item.id}`, {
			slug: 'restaurants',
			id: item.id
		});

		expect(data.others).toHaveLength(1);
		expect(rankedAtIn(data)).toEqual(['.mine.rankedAt']);
	});
});
