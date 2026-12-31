import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { answer, opponentIndex, start, type Bucket, type Result } from '#lib/ranking/engine.ts';
import { createDb, type Db } from '#lib/server/db/index.ts';
import { matchups, rankings, wants, type Item, type User } from '#lib/server/db/schema.ts';
import { compare } from '#lib/server/compare.ts';
import { InputError, NotFound } from '#lib/server/errors.ts';
import { createItem, deleteItem, updateItem } from '#lib/server/items.ts';
import {
	bucketOrder,
	rankedList,
	removeRanking,
	saveRanking,
	updateRankingDetails,
	type Answer
} from '#lib/server/rankings.ts';
import { saveTopic, setTopicArchived } from '#lib/server/topics.ts';
import { addWant, removeWant, wantList } from '#lib/server/wants.ts';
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

/** A user with a topic of their own, holding items with the given names. */
async function setup(...names: string[]) {
	const user = await makeUser(db);
	const topic = await saveTopic(db, {
		name: `Topic ${++topics}`,
		icon: '⭐',
		doneLabel: 'Done',
		wantLabel: 'Want',
		fields: []
	});
	const items: Item[] = [];
	for (const name of names) {
		const result = await createItem(db, user.id, {
			topicId: topic.id,
			name,
			fields: {},
			confirmedNew: true
		});
		if (result.kind === 'created') items.push(result.item);
	}
	return { user, topic, items };
}

/** The answers that put `item` at `target` within its bucket. */
async function answersFor(
	user: User,
	item: Item,
	bucket: Bucket,
	target: number
): Promise<Answer[]> {
	const order = await bucketOrder(db, user.id, item.topicId, bucket, item.id);
	const answers: Answer[] = [];
	let placement = start(order.length);
	for (let i = opponentIndex(placement); i !== null; i = opponentIndex(placement)) {
		const result: Result = target <= i ? 'new' : 'existing';
		answers.push({ opponentId: order[i]!.id, result });
		placement = answer(placement, result);
	}
	return answers;
}

async function rank(user: User, item: Item, bucket: Bucket = 'liked', target = 99) {
	const order = await bucketOrder(db, user.id, item.topicId, bucket, item.id);
	const answers = await answersFor(user, item, bucket, Math.min(target, order.length));
	return saveRanking(db, user.id, { itemId: item.id, bucket, answers });
}

const names = async (user: User, topicId: string, bucket: Bucket = 'liked') =>
	(await bucketOrder(db, user.id, topicId, bucket)).map((i) => i.name);

const positions = async (user: User, bucket: Bucket = 'liked') =>
	(
		await db
			.select()
			.from(rankings)
			.where(and(eq(rankings.userId, user.id), eq(rankings.bucket, bucket)))
			.orderBy(rankings.position)
	).map((r) => r.position);

async function snapshot(user: User) {
	return {
		rankings: await db
			.select()
			.from(rankings)
			.where(eq(rankings.userId, user.id))
			.orderBy(rankings.itemId),
		wants: await db.select().from(wants).where(eq(wants.userId, user.id)),
		matchups: await db.select().from(matchups).where(eq(matchups.userId, user.id))
	};
}

describe('saving a ranking', () => {
	it('needs no answers for the first item', async () => {
		const { user, topic, items } = await setup('A');
		const result = await saveRanking(db, user.id, {
			itemId: items[0]!.id,
			bucket: 'liked',
			answers: []
		});
		expect(result).toEqual({ kind: 'saved' });
		expect(await names(user, topic.id)).toEqual(['A']);
	});

	it('puts items where the answers say', async () => {
		const { user, topic, items } = await setup('A', 'B', 'C', 'D', 'E');
		const [a, b, c, d, e] = items as [Item, Item, Item, Item, Item];
		await rank(user, a);
		await rank(user, b, 'liked', 0);
		await rank(user, c, 'liked', 2);
		await rank(user, d, 'liked', 1);
		await rank(user, e, 'liked', 2);
		expect(await names(user, topic.id)).toEqual(['B', 'D', 'E', 'A', 'C']);
		expect(await positions(user)).toEqual([0, 1, 2, 3, 4]);
	});

	it('puts a tie just below its opponent', async () => {
		const { user, topic, items } = await setup('A', 'B', 'C', 'New');
		for (const item of items.slice(0, 3)) await rank(user, item);
		const order = await bucketOrder(db, user.id, topic.id, 'liked');
		await saveRanking(db, user.id, {
			itemId: items[3]!.id,
			bucket: 'liked',
			answers: [{ opponentId: order[1]!.id, result: 'tie' }]
		});
		expect(await names(user, topic.id)).toEqual(['A', 'B', 'New', 'C']);
	});

	it('moves a re-ranked item between buckets and renumbers both', async () => {
		const { user, topic, items } = await setup('A', 'B', 'C', 'D');
		const [a, b, c, d] = items as [Item, Item, Item, Item];
		for (const item of [a, b, c]) await rank(user, item);
		await rank(user, d, 'fine');

		await rank(user, b, 'fine', 0);

		expect(await names(user, topic.id)).toEqual(['A', 'C']);
		expect(await names(user, topic.id, 'fine')).toEqual(['B', 'D']);
		expect(await positions(user)).toEqual([0, 1]);
		expect(await positions(user, 'fine')).toEqual([0, 1]);
	});

	it('keeps the note and date when re-ranking', async () => {
		const { user, topic, items } = await setup('A');
		await rank(user, items[0]!);
		await updateRankingDetails(db, user.id, items[0]!.id, {
			note: ' great ',
			doneOn: '2026-05-04'
		});
		await rank(user, items[0]!, 'fine');
		expect((await rankedList(db, user.id, topic.id))[0]).toMatchObject({
			bucket: 'fine',
			note: 'great',
			doneOn: '2026-05-04'
		});
	});

	it('takes the item off the want list and keeps every matchup answer', async () => {
		const { user, topic, items } = await setup('A', 'B');
		await rank(user, items[0]!);
		await addWant(db, user.id, items[1]!.id);

		await rank(user, items[1]!, 'liked', 0);

		expect(await wantList(db, user.id, topic.id)).toEqual([]);
		expect((await snapshot(user)).matchups).toMatchObject([
			{ itemId: items[1]!.id, opponentId: items[0]!.id, result: 'new' }
		]);
	});

	it.each([
		[
			'an opponent that has moved',
			(a: Answer[], other: string) => [{ ...a[0]!, opponentId: other }, ...a.slice(1)]
		],
		['too few answers', (a: Answer[]) => a.slice(0, -1)],
		['too many answers', (a: Answer[]) => [...a, a[0]!]]
	])('reports %s as stale and writes nothing', async (_, spoil) => {
		const { user, items } = await setup('A', 'B', 'C', 'New');
		const [a, b, c, fresh] = items as [Item, Item, Item, Item];
		for (const item of [a, b, c]) await rank(user, item);
		await addWant(db, user.id, fresh.id);
		const answers = await answersFor(user, fresh, 'liked', 3);
		const before = await snapshot(user);

		const result = await saveRanking(db, user.id, {
			itemId: fresh.id,
			bucket: 'liked',
			answers: spoil(answers, a.id)
		});

		expect(result).toEqual({ kind: 'stale' });
		expect(await snapshot(user)).toEqual(before);
	});

	it('takes nothing but the opponent and the result from an answer', async () => {
		const { user, items } = await setup('A', 'B');
		const other = await makeUser(db);
		await rank(user, items[0]!);
		const forged = {
			opponentId: items[0]!.id,
			result: 'new' as const,
			userId: other.id,
			itemId: items[0]!.id,
			id: '00000000-0000-4000-8000-000000000000',
			createdAt: new Date('2000-01-01')
		};

		await saveRanking(db, user.id, { itemId: items[1]!.id, bucket: 'liked', answers: [forged] });

		expect((await snapshot(other)).matchups).toEqual([]);
		const [stored] = (await snapshot(user)).matchups;
		expect(stored).toMatchObject({ userId: user.id, itemId: items[1]!.id });
		expect(stored!.id).not.toBe(forged.id);
		expect(stored!.createdAt.getFullYear()).not.toBe(2000);
	});

	it('refuses a bucket or result it does not know', async () => {
		const { user, items } = await setup('A', 'B');
		await rank(user, items[0]!);
		await expect(
			saveRanking(db, user.id, { itemId: items[1]!.id, bucket: 'loved' as Bucket, answers: [] })
		).rejects.toThrow(InputError);
		await expect(
			saveRanking(db, user.id, {
				itemId: items[1]!.id,
				bucket: 'liked',
				answers: [{ opponentId: items[0]!.id, result: 'both' as Result }]
			})
		).rejects.toThrow(InputError);
	});
});

describe('saving at once', () => {
	/** Separate pools, so each save has its own connection. */
	async function onSeparateConnections<T>(count: number, run: (db: Db, i: number) => Promise<T>) {
		const connections = Array.from({ length: count }, () => createDb(database.url));
		try {
			return await Promise.all(connections.map((c, i) => run(c.db, i)));
		} finally {
			await Promise.all(connections.map((c) => c.close()));
		}
	}

	it('leaves no gaps or repeats after 10 first items', async () => {
		const { user, items } = await setup(...'ABCDEFGHIJ');

		const results = await onSeparateConnections(10, (own, i) =>
			saveRanking(own, user.id, { itemId: items[i]!.id, bucket: 'liked', answers: [] })
		);

		// Only one of them saw an empty list; the rest have to start again.
		expect(results.filter((r) => r.kind === 'saved')).toHaveLength(1);
		expect(await positions(user)).toEqual([0]);
	});

	it('keeps positions whole when saves of different buckets and items overlap', async () => {
		const { user, topic, items } = await setup(...'ABCDEFGHIJ');
		await rank(user, items[0]!);
		const top = items[0]!.id;

		const results = await onSeparateConnections(9, (own, i) =>
			saveRanking(own, user.id, {
				itemId: items[i + 1]!.id,
				bucket: 'liked',
				answers: [{ opponentId: top, result: 'existing' }]
			})
		);

		const saved = results.filter((r) => r.kind === 'saved').length;
		const order = await names(user, topic.id);
		expect(order).toHaveLength(saved + 1);
		expect(await positions(user)).toEqual(order.map((_, i) => i));
	});

	it('leaves one ranking when the same save arrives twice', async () => {
		const { user, items } = await setup('A', 'B');
		await rank(user, items[0]!);
		const input = {
			itemId: items[1]!.id,
			bucket: 'liked' as const,
			answers: [{ opponentId: items[0]!.id, result: 'new' as const }]
		};

		const results = await onSeparateConnections(2, (own) => saveRanking(own, user.id, input));

		expect(results).toEqual([{ kind: 'saved' }, { kind: 'saved' }]);
		expect(await positions(user)).toEqual([0, 1]);
	});
});

describe('removing', () => {
	it('closes the gap', async () => {
		const { user, topic, items } = await setup('A', 'B', 'C');
		for (const item of items) await rank(user, item);
		await removeRanking(db, user.id, items[1]!.id);
		expect(await names(user, topic.id)).toEqual(['A', 'C']);
		expect(await positions(user)).toEqual([0, 1]);
	});

	it('closes the gap in every list when the item itself is deleted', async () => {
		const { user, topic, items } = await setup('A', 'B', 'C');
		const other = await makeUser(db);
		for (const item of items) {
			await rank(user, item);
			await rank(other, item);
		}
		const admin = await makeUser(db, { isAdmin: true });

		await deleteItem(db, admin, items[1]!.id);

		for (const who of [user, other]) {
			expect(await names(who, topic.id)).toEqual(['A', 'C']);
			expect(await positions(who)).toEqual([0, 1]);
		}
	});
});

describe('lists', () => {
	it('hide scores until the fifth ranked item', async () => {
		const { user, topic, items } = await setup('A', 'B', 'C', 'D', 'E');
		const buckets: Bucket[] = ['disliked', 'fine', 'liked', 'liked'];
		for (const [i, bucket] of buckets.entries()) await rank(user, items[i]!, bucket);

		let list = await rankedList(db, user.id, topic.id);
		expect(list.map((e) => e.score)).toEqual([null, null, null, null]);
		expect(list.map((e) => [e.rank, e.item.name])).toEqual([
			[1, 'C'],
			[2, 'D'],
			[3, 'B'],
			[4, 'A']
		]);

		await rank(user, items[4]!, 'fine');
		list = await rankedList(db, user.id, topic.id);
		expect(list.map((e) => e.score)).toEqual([10, 6.7, 6.6, 3.4, 3.3]);
	});

	it('compare only shared items, in the first user’s order', async () => {
		const { user, topic, items } = await setup('A', 'B', 'C');
		const other = await makeUser(db);
		for (const item of items) await rank(user, item);
		await rank(other, items[2]!);
		await rank(other, items[0]!);

		const shared = await compare(db, user.id, other.id, topic.id);

		expect(shared.map((s) => [s.item.name, s.a.rank, s.b.rank])).toEqual([
			['A', 1, 2],
			['C', 3, 1]
		]);
	});
});

describe('want list', () => {
	it('adds once, removes, and ignores items already ranked', async () => {
		const { user, topic, items } = await setup('A', 'B');
		await addWant(db, user.id, items[0]!.id);
		await addWant(db, user.id, items[0]!.id);
		await rank(user, items[1]!);
		await addWant(db, user.id, items[1]!.id);
		expect((await wantList(db, user.id, topic.id)).map((i) => i.name)).toEqual(['A']);

		await removeWant(db, user.id, items[0]!.id);
		expect(await wantList(db, user.id, topic.id)).toEqual([]);
	});
});

describe('notes and archived topics', () => {
	it('refuse a bad date and a note on an unranked item', async () => {
		const { user, items } = await setup('A', 'B');
		await rank(user, items[0]!);
		for (const doneOn of ['2026-02-30', 'yesterday', '0000-01-01']) {
			await expect(
				updateRankingDetails(db, user.id, items[0]!.id, { note: '', doneOn })
			).rejects.toThrow(InputError);
		}
		await expect(
			updateRankingDetails(db, user.id, items[1]!.id, { note: 'x', doneOn: null })
		).rejects.toThrow(NotFound);
	});

	it('cannot change once archived', async () => {
		const { user, topic, items } = await setup('A', 'B');
		await rank(user, items[0]!);
		await setTopicArchived(db, topic.id, true);

		await expect(rank(user, items[1]!)).rejects.toThrow(InputError);
		await expect(removeRanking(db, user.id, items[0]!.id)).rejects.toThrow(InputError);
		await expect(addWant(db, user.id, items[1]!.id)).rejects.toThrow(InputError);
		await expect(
			updateRankingDetails(db, user.id, items[0]!.id, { note: 'x', doneOn: null })
		).rejects.toThrow(InputError);
		expect(await rankedList(db, user.id, topic.id)).toHaveLength(1);
	});
});

describe('when it was ranked', () => {
	const long = new Date('2020-01-01T00:00:00Z');
	const mineOf = (user: User) => eq(rankings.userId, user.id);
	/** Puts every date of this person's far back, so that any change to one shows. */
	const age = (user: User) =>
		db.update(rankings).set({ rankedAt: long, createdAt: long }).where(mineOf(user));
	const dates = async (user: User, topicId: string) =>
		Object.fromEntries(
			(await rankedList(db, user.id, topicId)).map((e) => [e.item.name, e.rankedAt])
		);
	const recent = (date: Date) => Math.abs(Date.now() - date.getTime()) < 60_000;

	it('is now for a new ranking, and others that move down keep theirs', async () => {
		const { user, topic, items } = await setup('Old', 'New');
		await rank(user, items[0]!);
		expect(recent((await dates(user, topic.id)).Old!)).toBe(true);
		await age(user);

		await rank(user, items[1]!, 'liked', 0);

		const after = await dates(user, topic.id);
		expect(after.Old).toEqual(long);
		expect(recent(after.New!)).toBe(true);
	});

	it('is set to now by ranking again, even with no questions to answer', async () => {
		const { user, topic, items } = await setup('Only');
		await rank(user, items[0]!);
		await age(user);

		await rank(user, items[0]!);

		expect(recent((await dates(user, topic.id)).Only!)).toBe(true);
		const [stored] = await db.select().from(rankings).where(mineOf(user));
		expect(stored!.createdAt).toEqual(long);
	});

	it('is not changed by a note, a visit date or the item’s details', async () => {
		const { user, topic, items } = await setup('Kept');
		await rank(user, items[0]!);
		await age(user);

		await updateRankingDetails(db, user.id, items[0]!.id, {
			note: 'Still good.',
			doneOn: '2026-01-02'
		});
		await updateItem(db, items[0]!.id, { name: 'Renamed', fields: {} });

		expect((await dates(user, topic.id)).Renamed).toEqual(long);
	});
});
