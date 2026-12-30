import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { items, rankings, wants, type Item, type Topic, type User } from '#lib/server/db/schema.ts';
import { Forbidden, InputError } from '#lib/server/errors.ts';
import { createItem, deleteItem, findExact, nameKey, updateItem } from '#lib/server/items.ts';
import { listTopics, saveTopic, setTopicArchived } from '#lib/server/topics.ts';
import { makeUser, starterTopic } from '../support/factories';
import { testDb } from '../support/pg';

let database: Awaited<ReturnType<typeof testDb>>;
let user: User;
let restaurants: Topic;
let movies: Topic;

beforeAll(async () => {
	database = await testDb();
	user = await makeUser(database.db);
	restaurants = await starterTopic(database.db, 'restaurants');
	movies = await starterTopic(database.db, 'movies');
});
afterAll(() => database.close());

async function add(
	name: string,
	fields: Record<string, string> = {},
	topic = restaurants,
	by = user
): Promise<Item> {
	const result = await createItem(database.db, by.id, {
		topicId: topic.id,
		name,
		fields,
		confirmedNew: true
	});
	if (result.kind !== 'created') throw new Error('not created');
	return result.item;
}

const stored = async (id: string) =>
	(await database.db.select().from(items).where(eq(items.id, id)))[0];

describe('names', () => {
	it('ignore case, spacing and apostrophe style when matching', async () => {
		await add("Joe's Pizza");

		const matches = await findExact(database.db, restaurants.id, "  joe's   PIZZA ");
		expect(matches.map((i) => i.name)).toEqual(["Joe's Pizza"]);
		expect(nameKey('Joe’s  Pizza')).toBe(nameKey("joe's pizza"));
	});

	it('match only within their topic', async () => {
		await add('Shared Name');
		expect(await findExact(database.db, movies.id, 'Shared Name')).toEqual([]);
	});

	it('are offered back when taken, unless the user confirms a new one', async () => {
		await add('Thai Garden');
		const input = { topicId: restaurants.id, name: 'thai garden', fields: {} };

		const asked = await createItem(database.db, user.id, { ...input, confirmedNew: false });
		expect(asked.kind).toBe('exists');

		const confirmed = await createItem(database.db, user.id, { ...input, confirmedNew: true });
		expect(confirmed.kind).toBe('created');
		expect(await findExact(database.db, restaurants.id, 'Thai Garden')).toHaveLength(2);
	});

	it('are not duplicated by two unconfirmed adds at once', async () => {
		const input = { topicId: restaurants.id, name: 'Twice', fields: {}, confirmedNew: false };
		const results = await Promise.all([
			createItem(database.db, user.id, input),
			createItem(database.db, user.id, input)
		]);
		expect(results.map((r) => r.kind).sort()).toEqual(['created', 'exists']);
	});

	it.each(['   ', '', ' \t\n', 'x'.repeat(201), 'nul\u0000byte'])('refuse %j', async (name) => {
		await expect(add(name)).rejects.toThrow(InputError);
	});

	it.each(['🍕🍕', 'Café Zoë', "O'Brien's", 'x'.repeat(200)])('keep %s as typed', async (name) => {
		expect((await add(`  ${name}  `)).name).toBe(name);
	});
});

describe('extra fields', () => {
	it('refuse a non-number in a number field', async () => {
		await expect(add('A Film', { year: 'soon' }, movies)).rejects.toThrow(InputError);
		expect((await add('B Film', { year: ' 1999 ' }, movies)).fields).toEqual({ year: 1999 });
	});

	it('drop blank values and unknown keys', async () => {
		const item = await add('Plain', { city: ' ', cuisine: ' Thai ', nope: 'x' });
		expect(item.fields).toEqual({ cuisine: 'Thai' });
	});

	it('keep old values when a field is removed, and keys when a label changes', async () => {
		const topic = await saveTopic(database.db, {
			name: 'Books',
			icon: '📚',
			doneLabel: 'Read',
			wantLabel: 'Want to read',
			fields: [
				{ label: 'Author', type: 'text' },
				{ label: 'Pages', type: 'text' }
			]
		});
		expect(topic.fields.map((f) => f.key)).toEqual(['author', 'pages']);
		const book = await add('Dune', { author: 'Herbert', pages: 'many' }, topic);

		const renamed = await saveTopic(
			database.db,
			{ ...topic, fields: [{ key: 'author', label: 'Writer', type: 'text' }] },
			topic.id
		);
		expect(renamed.fields).toEqual([{ key: 'author', label: 'Writer', type: 'text' }]);

		const updated = await updateItem(database.db, book.id, {
			name: 'Dune',
			fields: { author: 'F. Herbert' }
		});
		expect(updated.fields).toEqual({ author: 'F. Herbert', pages: 'many' });

		// The field comes back as a number, which the stored "many" does not fit.
		await saveTopic(
			database.db,
			{
				...topic,
				fields: [
					{ key: 'author', label: 'Writer', type: 'text' },
					{ label: 'Pages', type: 'number' }
				]
			},
			topic.id
		);
		expect((await findExact(database.db, topic.id, 'Dune'))[0]?.fields.pages).toBe('many');
		const kept = await updateItem(database.db, book.id, {
			name: 'Dune',
			fields: { author: 'F. Herbert', pages: 'many' }
		});
		expect(kept.fields.pages).toBe('many');
		await expect(
			updateItem(database.db, book.id, { name: 'Dune', fields: { pages: 'lots' } })
		).rejects.toThrow(InputError);
	});
});

describe('topics', () => {
	it('get distinct slugs and field keys', async () => {
		const input = {
			name: 'Bars & Pubs!',
			icon: '🍺',
			doneLabel: 'Been',
			wantLabel: 'Want to go',
			fields: [
				{ label: 'Area', type: 'text' as const },
				{ label: 'area ', type: 'text' as const }
			]
		};
		await expect(saveTopic(database.db, input)).rejects.toThrow(InputError);
		const first = await saveTopic(database.db, { ...input, fields: [] });
		const second = await saveTopic(database.db, { ...input, fields: [] });
		expect([first.slug, second.slug]).toEqual(['bars-pubs', 'bars-pubs-2']);
		await expect(saveTopic(database.db, { ...input, name: ' ' })).rejects.toThrow(InputError);
	});

	it('leave the list when archived, and accept no new items', async () => {
		const topic = await saveTopic(database.db, {
			name: 'Old things',
			icon: '🕰',
			doneLabel: 'Done',
			wantLabel: 'Want',
			fields: []
		});
		const item = await add('Relic', {}, topic);
		await setTopicArchived(database.db, topic.id, true);

		expect((await listTopics(database.db)).map((t) => t.id)).not.toContain(topic.id);
		expect((await listTopics(database.db, { includeArchived: true })).map((t) => t.id)).toContain(
			topic.id
		);
		await expect(add('Newer relic', {}, topic)).rejects.toThrow(InputError);
		await expect(updateItem(database.db, item.id, { name: 'x', fields: {} })).rejects.toThrow(
			InputError
		);
	});
});

describe('deleting an item', () => {
	it('is allowed for its creator while nobody else has ranked or saved it', async () => {
		const creator = await makeUser(database.db);
		const item = await add('Mine alone', {}, restaurants, creator);
		await database.db.insert(wants).values({ userId: creator.id, itemId: item.id });

		await deleteItem(database.db, creator, item.id);

		expect(await stored(item.id)).toBeUndefined();
	});

	it.each(['ranked', 'saved'])('needs an admin once someone else has %s it', async (how) => {
		const creator = await makeUser(database.db);
		const other = await makeUser(database.db);
		const admin = await makeUser(database.db, { isAdmin: true });
		const item = await add(`Popular ${how}`, {}, restaurants, creator);
		if (how === 'saved') {
			await database.db.insert(wants).values({ userId: other.id, itemId: item.id });
		} else {
			await database.db.insert(rankings).values({
				userId: other.id,
				topicId: restaurants.id,
				itemId: item.id,
				bucket: 'liked',
				position: 0
			});
		}

		await expect(deleteItem(database.db, creator, item.id)).rejects.toThrow(Forbidden);
		expect(await stored(item.id)).toBeDefined();
		await deleteItem(database.db, admin, item.id);
		expect(await stored(item.id)).toBeUndefined();
	});

	it('is refused for a user who did not create it', async () => {
		const other = await makeUser(database.db);
		const item = await add('Not yours');
		await expect(deleteItem(database.db, other, item.id)).rejects.toThrow(Forbidden);
	});
});
