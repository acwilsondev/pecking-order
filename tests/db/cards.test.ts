/** What your own card says of an item somebody else rated, and the actions on it. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { closeDb, getDb } from '#lib/server/db/app.ts';
import { items, wants, type Item, type Topic, type User } from '#lib/server/db/schema.ts';
import { createItem, deleteItem, getItem } from '#lib/server/items.ts';
import { answer, opponentIndex, start } from '#lib/ranking/engine.ts';
import { bucketOrder, itemStates, saveRanking, type Answer } from '#lib/server/rankings.ts';
import { addWant } from '#lib/server/wants.ts';
import { actions, load } from '../../src/routes/t/[slug]/+page.server';
import { fakeEvent, outcome } from '../support/event';
import { makeUser, starterTopic } from '../support/factories';
import { testDb } from '../support/pg';

let database: Awaited<ReturnType<typeof testDb>>;
let me: User;
let other: User;
let topic: Topic;

beforeAll(async () => {
	database = await testDb();
	process.env.DATABASE_URL = database.url;
	me = await makeUser(getDb());
	other = await makeUser(getDb(), { isAdmin: true });
	topic = await starterTopic(getDb(), 'restaurants');
});
afterAll(async () => {
	await closeDb();
	await database.close();
});

async function item(name: string, slug: 'restaurants' | 'movies' = 'restaurants'): Promise<Item> {
	const result = await createItem(getDb(), other.id, {
		topicId: (await starterTopic(getDb(), slug)).id,
		name,
		fields: {},
		confirmedNew: true
	});
	if (result.kind !== 'created') throw new Error('not created');
	return result.item;
}

/** Ranks the item below everything already in its group. */
async function rank(user: User, itemId: string, bucket: 'liked' | 'disliked' = 'liked') {
	const { topicId } = await getItem(getDb(), itemId);
	const order = await bucketOrder(getDb(), user.id, topicId, bucket, itemId);
	const answers: Answer[] = [];
	let placement = start(order.length);
	for (let i = opponentIndex(placement); i !== null; i = opponentIndex(placement)) {
		answers.push({ opponentId: order[i]!.id, result: 'existing' });
		placement = answer(placement, 'existing');
	}
	await saveRanking(getDb(), user.id, { itemId, bucket, answers });
}

const act = (action: 'want' | 'unwant', itemId: string) =>
	outcome(() => {
		const event = fakeEvent(`/t/restaurants?/${action}`, { user: me, form: { itemId } });
		return (actions[action] as (event: unknown) => unknown)({
			...event,
			params: { slug: 'restaurants' }
		});
	});

const wantsOf = async (itemId: string) =>
	getDb().select().from(wants).where(eq(wants.itemId, itemId));

describe('your state for items somebody else rated', () => {
	it('is nothing, wanted or rated, for every item at once, in one query', async () => {
		const reader = await makeUser(getDb());
		const [none, wanted, rated, film] = [
			await item('None'),
			await item('Wanted'),
			await item('Rated'),
			await item('A film', 'movies')
		];
		await addWant(getDb(), reader.id, wanted.id);
		await rank(reader, rated.id, 'disliked');
		await rank(reader, film.id);
		await addWant(getDb(), other.id, none.id);
		const db = getDb();
		const query = vi.spyOn(db, 'execute');

		const states = await itemStates(
			db,
			reader.id,
			[none, wanted, rated, film].map((i) => i.id)
		);

		expect(query).toHaveBeenCalledTimes(1);
		query.mockRestore();
		expect(Object.fromEntries(states)).toEqual({
			[wanted.id]: { kind: 'want' },
			[rated.id]: { kind: 'rated', bucket: 'disliked', score: null },
			[film.id]: { kind: 'rated', bucket: 'liked', score: null }
		});
		expect((await itemStates(db, reader.id, [])).size).toBe(0);
	});

	it('gives a score once your own list in that topic has five', async () => {
		const reader = await makeUser(getDb());
		const made = [];
		for (const name of ['One', 'Two', 'Three', 'Four', 'Five']) {
			const one = await item(name);
			made.push(one);
			await rank(reader, one.id, name === 'Five' ? 'disliked' : 'liked');
		}

		const states = await itemStates(getDb(), reader.id, [made[4]!.id, made[3]!.id]);

		expect(states.get(made[4]!.id)).toEqual({ kind: 'rated', bucket: 'disliked', score: 3.3 });
		// Four were liked, and "One" is at the top of them.
		const one = await itemStates(getDb(), reader.id, [made[0]!.id]);
		expect(one.get(made[0]!.id)).toEqual({ kind: 'rated', bucket: 'liked', score: 10 });
		expect(states.get(made[3]!.id)).toEqual({ kind: 'rated', bucket: 'liked', score: 6.7 });
	});

	it('comes with another person’s list, and is only your own', async () => {
		const shown = await item('Shown');
		await rank(other, shown.id);
		await addWant(getDb(), me.id, shown.id);
		const event = fakeEvent(`/t/restaurants?tab=compare&with=${other.id}`, { user: me });

		const data = (await (load as (event: unknown) => unknown)({
			...event,
			params: { slug: topic.slug }
		})) as { mine: Record<string, unknown> };

		expect(data.mine[shown.id]).toEqual({ kind: 'want' });
	});
});

describe('saving from a card', () => {
	it('counts a double tap once, and takes it off again', async () => {
		const one = await item('Tapped twice');

		for (let i = 0; i < 2; i++) expect((await act('want', one.id)).status).toBe(200);
		expect(await wantsOf(one.id)).toHaveLength(1);

		for (let i = 0; i < 2; i++) expect((await act('unwant', one.id)).status).toBe(200);
		expect(await wantsOf(one.id)).toHaveLength(0);
	});

	it('says so when the item has been deleted meanwhile', async () => {
		const one = await item('Gone');
		await deleteItem(getDb(), other, one.id);
		expect(await getDb().select().from(items).where(eq(items.id, one.id))).toEqual([]);

		for (const action of ['want', 'unwant'] as const) {
			expect(await act(action, one.id)).toMatchObject({
				status: 404,
				data: { message: 'That has been deleted since this list was shown.' }
			});
		}
	});

	it('refuses an item of another topic', async () => {
		const film = await item('Elsewhere', 'movies');
		expect((await act('want', film.id)).status).toBe(404);
		expect(await wantsOf(film.id)).toHaveLength(0);
	});
});
