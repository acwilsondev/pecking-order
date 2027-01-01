import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '#lib/server/db/index.ts';
import type { Item, User } from '#lib/server/db/schema.ts';
import { createItem } from '#lib/server/items.ts';
import { saveRanking } from '#lib/server/rankings.ts';
import { queryKey, suggestItems } from '#lib/server/suggest.ts';
import { addWant } from '#lib/server/wants.ts';
import { makeUser, starterTopic } from '../support/factories';
import { testDb } from '../support/pg';

let database: Awaited<ReturnType<typeof testDb>>;
let db: Db;
let user: User;
let topicId: string;

async function add(name: string, fields = {}, topic = topicId): Promise<Item> {
	const result = await createItem(db, user.id, {
		topicId: topic,
		name,
		fields,
		confirmedNew: true
	});
	if (result.kind !== 'created') throw new Error('not created');
	return result.item;
}

const names = async (query: string) =>
	(await suggestItems(db, user.id, topicId, query)).map((s) => s.name);

beforeAll(async () => {
	database = await testDb();
	db = database.db;
	user = await makeUser(db);
	topicId = (await starterTopic(db, 'restaurants')).id;
	for (const name of [
		'Joe’s Pizza',
		'Café Olé',
		'100% Arabica',
		'snake_case Diner',
		'Back\\slash Bar',
		'🍣 Palace',
		'Burger Barn',
		'The Barn'
	]) {
		await add(name);
	}
	await add('Elsewhere Pizza', {}, (await starterTopic(db, 'movies')).id);
});
afterAll(() => database.close());

describe('suggestions', () => {
	it('forgive a missing apostrophe and a typo', async () => {
		expect(await names('joes piza')).toEqual(['Joe’s Pizza']);
		expect(await names("joe's")).toEqual(['Joe’s Pizza']);
		expect(await names('JOE’S  PIZZA')).toEqual(['Joe’s Pizza']);
	});

	it('ignore accents either way', async () => {
		expect(await names('cafe ole')).toEqual(['Café Olé']);
		expect(await names('cafè')).toEqual(['Café Olé']);
	});

	it('take %, _ and \\ literally', async () => {
		expect(await names('%')).toEqual(['100% Arabica']);
		expect(await names('_')).toEqual(['snake_case Diner']);
		expect(await names('\\')).toEqual(['Back\\slash Bar']);
	});

	it('find emoji and take one letter', async () => {
		expect(await names('🍣')).toEqual(['🍣 Palace']);
		expect(await names('j')).toEqual(['Joe’s Pizza']);
	});

	it('put names that start with it before names that only contain it', async () => {
		expect(await names('b')).toEqual([
			'Back\\slash Bar',
			'Burger Barn',
			'The Barn',
			'100% Arabica'
		]);
		expect((await names('the barn'))[0]).toBe('The Barn');
	});

	it('find nothing for unrelated words, blanks or another topic', async () => {
		expect(await names('quantum physics')).toEqual([]);
		expect(await names('   ')).toEqual([]);
		expect(await names("''")).toEqual([]);
		expect(await names('a\u0000b')).toEqual([]);
		expect(await names('elsewhere')).toEqual([]);
	});

	it('cut a query again after normalizing, which can make it far longer', () => {
		// One character that stands for eighteen.
		expect([...queryKey('\uFDFA'.repeat(200))]).toHaveLength(200);
		expect(queryKey('  Joe’s  ')).toBe("joe's");
	});

	it('are 8 at most', async () => {
		for (let i = 0; i < 10; i++) await add(`Noodle House ${i}`);
		expect(await names('noodle')).toHaveLength(8);
	});

	it('say what is already on your own lists', async () => {
		const ranked = await add('Taco Town', { city: 'Springfield', cuisine: 'Mexican' });
		const wanted = await add('Taco Truck');
		await add('Taco Temple');
		await saveRanking(db, user.id, { itemId: ranked.id, bucket: 'liked', answers: [] });
		await addWant(db, user.id, wanted.id);

		const found = await suggestItems(db, user.id, topicId, 'taco');

		expect(Object.fromEntries(found.map((s) => [s.name, s.mine]))).toEqual({
			'Taco Town': { kind: 'ranked', bucket: 'liked', score: null },
			'Taco Truck': { kind: 'want' },
			'Taco Temple': null
		});
		expect(found.find((s) => s.id === ranked.id)).toMatchObject({
			subtitle: 'Springfield · Mexican',
			posterPath: null
		});
		const other = await makeUser(db);
		expect((await suggestItems(db, other.id, topicId, 'taco')).map((s) => s.mine)).toEqual([
			null,
			null,
			null
		]);
	});
});
