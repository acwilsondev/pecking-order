/** Answering and taking back matchups in the "You sure?" arena. */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Bucket } from '#lib/ranking/engine.ts';
import { answerMatchup, arenaList, undoMatchup, type Winner } from '#lib/server/arena.ts';
import type { Db } from '#lib/server/db/index.ts';
import { matchups, rankings, type Item, type User } from '#lib/server/db/schema.ts';
import { InputError } from '#lib/server/errors.ts';
import { createItem, deleteItem } from '#lib/server/items.ts';
import {
	bucketOrder,
	removeRanking,
	saveRanking,
	updateRankingDetails,
	type Answer
} from '#lib/server/rankings.ts';
import { saveTopic, setTopicArchived } from '#lib/server/topics.ts';
import { makeUser } from '../support/factories';
import { testDb } from '../support/pg';

let database: Awaited<ReturnType<typeof testDb>>;
let db: Db;
let topics = 0;

beforeAll(async () => {
	database = await testDb();
	db = database.db;
});
afterAll(() => database.close());

/** Ranks the item below everything already in its group. */
async function rankLast(user: User, item: Item, bucket: Bucket = 'liked') {
	const order = await bucketOrder(db, user.id, item.topicId, bucket, item.id);
	const answers: Answer[] = [];
	for (let lo = 0; lo < order.length;) {
		const mid = Math.floor((lo + order.length) / 2);
		answers.push({ opponentId: order[mid]!.id, result: 'existing' });
		lo = mid + 1;
	}
	await saveRanking(db, user.id, { itemId: item.id, bucket, answers });
}

/** A user with a topic of their own and a ranked list, best first in each group. */
async function setup(liked: string[], fine: string[] = []) {
	const user = await makeUser(db);
	const topic = await saveTopic(db, {
		name: `Arena ${++topics}`,
		icon: '⭐',
		doneLabel: 'Done',
		wantLabel: 'Want',
		fields: []
	});
	const items: Record<string, Item> = {};
	for (const name of [...liked, ...fine]) {
		const made = await createItem(db, user.id, {
			topicId: topic.id,
			name,
			fields: {},
			confirmedNew: true
		});
		if (made.kind !== 'created') throw new Error('not created');
		items[name] = made.item;
		await rankLast(user, made.item, liked.includes(name) ? 'liked' : 'fine');
	}
	// Long ago, so that a new date stands out.
	await db
		.update(rankings)
		.set({ rankedAt: sql`timestamptz '2020-01-02 03:04:05.123456Z'` })
		.where(eq(rankings.userId, user.id));
	await db.delete(matchups).where(eq(matchups.userId, user.id));

	const answer = (higher: string, lower: string, winner: Winner, id: string = randomUUID()) =>
		answerMatchup(db, user.id, topic.id, {
			id,
			bucket: liked.includes(higher) ? 'liked' : 'fine',
			higherId: items[higher]!.id,
			lowerId: items[lower]!.id,
			winner
		});
	const undo = (id: string) => undoMatchup(db, user.id, topic.id, id);
	const names = async (bucket: Bucket = 'liked') =>
		(await bucketOrder(db, user.id, topic.id, bucket)).map((i) => i.name);
	return { user, topic, items, answer, undo, names };
}

/** Everything of the user's that an answer could touch, dates to the microsecond. */
async function snapshot(user: User) {
	return {
		rankings: await db
			.select({
				itemId: rankings.itemId,
				bucket: rankings.bucket,
				position: rankings.position,
				note: rankings.note,
				doneOn: rankings.doneOn,
				createdAt: rankings.createdAt,
				updatedAt: rankings.updatedAt,
				rankedAt: sql<string>`${rankings.rankedAt}::text`
			})
			.from(rankings)
			.where(eq(rankings.userId, user.id))
			.orderBy(rankings.itemId),
		matchups: await db
			.select()
			.from(matchups)
			.where(eq(matchups.userId, user.id))
			.orderBy(matchups.id)
	};
}

/** The names of the items whose ranking date has changed. */
async function redated(user: User, items: Record<string, Item>) {
	const fresh = (await snapshot(user)).rankings.filter((r) => !r.rankedAt.startsWith('2020'));
	return Object.keys(items)
		.filter((name) => fresh.some((r) => r.itemId === items[name]!.id))
		.sort();
}

describe('the arena list', () => {
	it('has each group best first, with ranks across the whole list', async () => {
		const { user, topic, items } = await setup(['A', 'B'], ['C']);

		const list = await arenaList(db, user.id, topic);

		expect(list.liked.map((i) => [i.name, i.rank])).toEqual([
			['A', 1],
			['B', 2]
		]);
		expect(list.fine).toEqual([
			{
				id: items.C!.id,
				name: 'C',
				subtitle: '',
				posterPath: null,
				source: null,
				rank: 3,
				rankedAt: Date.parse('2020-01-02T03:04:05.123Z')
			}
		]);
		expect(list.disliked).toEqual([]);
	});
});

describe('answering a matchup', () => {
	it('puts the lower item, if it wins, directly above the one it beat', async () => {
		const { user, items, answer, names } = await setup(['A', 'B', 'C', 'D', 'E'], ['X', 'Y']);
		await updateRankingDetails(db, user.id, items.D!.id, { note: 'Good.', doneOn: '2024-02-03' });
		const before = await snapshot(user);

		const result = await answer('B', 'D', 'lower');

		expect(result).toEqual({
			kind: 'saved',
			move: { itemId: items.D!.id, name: 'D', from: 4, to: 2 }
		});
		expect(await names()).toEqual(['A', 'D', 'B', 'C', 'E']);
		expect(await names('fine')).toEqual(['X', 'Y']);
		const after = await snapshot(user);
		expect(after.rankings.map((r) => r.position).sort()).toEqual([0, 0, 1, 1, 2, 3, 4]);
		const kept = ({ rankings: rows }: typeof before) =>
			rows.map(({ itemId, bucket, note, doneOn, createdAt }) => ({
				itemId,
				bucket,
				note,
				doneOn,
				createdAt
			}));
		expect(kept(after)).toEqual(kept(before));
		expect(await redated(user, items)).toEqual(['B', 'D']);
		expect(after.matchups).toMatchObject([
			{ itemId: items.D!.id, opponentId: items.B!.id, result: 'new' }
		]);
		expect(after.matchups[0]!.arena).not.toBeNull();
	});

	it('counts ranks across groups when a lower group moves', async () => {
		const { answer, names } = await setup(['A'], ['X', 'Y']);

		expect(await answer('X', 'Y', 'lower')).toMatchObject({ move: { name: 'Y', from: 3, to: 2 } });
		expect(await names('fine')).toEqual(['Y', 'X']);
	});

	for (const [winner, stored] of [
		['higher', 'existing'],
		['tie', 'tie']
	] as const) {
		it(`moves nothing but dates both when the answer is ${winner}`, async () => {
			const { user, items, answer, names } = await setup(['A', 'B', 'C']);

			expect(await answer('A', 'B', winner)).toEqual({ kind: 'saved', move: null });

			expect(await names()).toEqual(['A', 'B', 'C']);
			expect(await redated(user, items)).toEqual(['A', 'B']);
			expect((await snapshot(user)).matchups).toMatchObject([
				{ itemId: items.B!.id, opponentId: items.A!.id, result: stored }
			]);
		});
	}

	it('counts a double tap or a resent request once', async () => {
		const { user, answer, names } = await setup(['A', 'B', 'C']);
		const id = randomUUID();

		const [first, second] = await Promise.all([
			answer('B', 'C', 'lower', id),
			answer('B', 'C', 'lower', id)
		]);
		const once = await snapshot(user);
		const third = await answer('B', 'C', 'lower', id);

		expect(first).toMatchObject({ kind: 'saved', move: { from: 3, to: 2 } });
		expect(second).toEqual(first);
		expect(third).toEqual(first);
		expect(once.matchups).toHaveLength(1);
		expect(await snapshot(user)).toEqual(once);
		expect(await names()).toEqual(['A', 'C', 'B']);
	});

	it('writes nothing when the two have swapped since they were shown', async () => {
		const { user, items, answer } = await setup(['A', 'B', 'C']);
		await removeRanking(db, user.id, items.A!.id);
		await rankLast(user, items.A!);
		const before = await snapshot(user);

		for (const winner of ['higher', 'lower', 'tie'] as const) {
			expect(await answer('A', 'B', winner)).toEqual({ kind: 'stale' });
		}
		expect(await snapshot(user)).toEqual(before);
	});

	it('writes nothing when one has changed group, or is off the list or gone', async () => {
		const { user, topic, items, answer } = await setup(['A', 'B', 'C', 'D']);
		await removeRanking(db, user.id, items.B!.id);
		await rankLast(user, items.B!, 'fine');
		await removeRanking(db, user.id, items.C!.id);
		await deleteItem(db, user, items.D!.id);
		const before = await snapshot(user);

		expect(await answer('A', 'B', 'lower')).toEqual({ kind: 'stale' });
		expect(await answer('A', 'C', 'lower')).toEqual({ kind: 'stale' });
		expect(await answer('A', 'D', 'lower')).toEqual({ kind: 'stale' });
		expect(await snapshot(user)).toEqual(before);
		expect((await arenaList(db, user.id, topic)).liked.map((i) => i.name)).toEqual(['A']);
	});

	it('still applies when the pair has only moved together', async () => {
		const { user, items, answer, names } = await setup(['A', 'B', 'C']);
		await removeRanking(db, user.id, items.A!.id);

		expect(await answer('B', 'C', 'lower')).toMatchObject({ move: { from: 2, to: 1 } });
		expect(await names()).toEqual(['C', 'B']);
	});

	it('refuses an archived topic, and what makes no sense', async () => {
		const { user, topic, items } = await setup(['A', 'B']);
		const good = {
			id: randomUUID(),
			bucket: 'liked' as const,
			higherId: items.A!.id,
			lowerId: items.B!.id,
			winner: 'lower' as const
		};
		const before = await snapshot(user);
		for (const bad of [
			{ ...good, id: 'x' },
			{ ...good, bucket: 'great' as Bucket },
			{ ...good, winner: 'both' as Winner },
			{ ...good, higherId: 'x' }
		]) {
			await expect(answerMatchup(db, user.id, topic.id, bad)).rejects.toThrow(InputError);
		}
		await setTopicArchived(db, topic.id, true);
		await expect(answerMatchup(db, user.id, topic.id, good)).rejects.toThrow(InputError);
		expect(await snapshot(user)).toEqual(before);
	});

	it('leaves other people’s lists alone', async () => {
		const { items, answer } = await setup(['A', 'B']);
		const other = await makeUser(db);
		await rankLast(other, items.A!);
		await rankLast(other, items.B!);
		const before = await snapshot(other);

		await answer('A', 'B', 'lower');

		expect(await snapshot(other)).toEqual(before);
	});
});

describe('taking an answer back', () => {
	for (const winner of ['lower', 'higher', 'tie'] as const) {
		it(`restores the order, both dates and the history after "${winner}"`, async () => {
			const { user, answer, undo } = await setup(['A', 'B', 'C', 'D']);
			const before = await snapshot(user);
			const id = randomUUID();
			await answer('A', 'C', winner, id);

			expect(await undo(id)).toEqual({ kind: 'undone' });

			expect(await snapshot(user)).toEqual(before);
		});
	}

	it('walks back one answer at a time, newest first', async () => {
		const { user, answer, undo } = await setup(['A', 'B', 'C']);
		const start = await snapshot(user);
		const [first, second] = [randomUUID(), randomUUID()];
		await answer('A', 'B', 'lower', first);
		const between = await snapshot(user);
		await answer('A', 'C', 'lower', second);

		await expect(undo(first)).rejects.toThrow('list has changed');
		expect(await undo(second)).toEqual({ kind: 'undone' });
		expect(await snapshot(user)).toEqual(between);
		expect(await undo(first)).toEqual({ kind: 'undone' });
		expect(await snapshot(user)).toEqual(start);
	});

	it('is refused once the list has changed, and writes nothing', async () => {
		const { user, items, answer, undo } = await setup(['A', 'B', 'C']);
		const id = randomUUID();
		await answer('A', 'B', 'lower', id);
		await removeRanking(db, user.id, items.C!.id);
		const before = await snapshot(user);

		await expect(undo(id)).rejects.toThrow('list has changed');
		expect(await snapshot(user)).toEqual(before);
	});

	it('is not put off by a note or a date written since, and keeps them', async () => {
		const { user, items, answer, undo, names } = await setup(['A', 'B']);
		const id = randomUUID();
		await answer('A', 'B', 'lower', id);
		await updateRankingDetails(db, user.id, items.B!.id, { note: 'New.', doneOn: '2025-05-05' });

		expect(await undo(id)).toEqual({ kind: 'undone' });

		expect(await names()).toEqual(['A', 'B']);
		expect((await snapshot(user)).rankings).toContainEqual(
			expect.objectContaining({ note: 'New.', doneOn: '2025-05-05' })
		);
	});

	it('finds nothing to do when asked twice, or for someone else’s answer', async () => {
		const { user, topic, answer, undo, names } = await setup(['A', 'B']);
		const id = randomUUID();
		await answer('A', 'B', 'lower', id);
		const other = await makeUser(db);

		expect(await undoMatchup(db, other.id, topic.id, id)).toEqual({ kind: 'gone' });
		expect(await names()).toEqual(['B', 'A']);
		expect(await undo(id)).toEqual({ kind: 'undone' });
		const before = await snapshot(user);
		expect(await undo(id)).toEqual({ kind: 'gone' });
		expect(await snapshot(user)).toEqual(before);
	});

	it('cannot take back first-time ranking', async () => {
		const { user, topic, items } = await setup(['A', 'B']);
		await removeRanking(db, user.id, items.B!.id);
		await rankLast(user, items.B!);
		const [row] = await db.select().from(matchups).where(eq(matchups.userId, user.id));

		expect(await undoMatchup(db, user.id, topic.id, row!.id)).toEqual({ kind: 'gone' });
	});
});
