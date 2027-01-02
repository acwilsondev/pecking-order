/**
 * The "You sure?" arena: pairs from a ranked list, asked about again. Every answer is saved as it
 * is given, and each can be taken back while the list is as that answer left it.
 */
import { and, asc, eq, sql } from 'drizzle-orm';
import { subtitle } from '../format.ts';
import { BUCKETS, type Bucket } from '../ranking/engine.ts';
import type { Db } from './db/index.ts';
import { items, matchups, rankings, type ArenaRecord, type Item, type Topic } from './db/schema.ts';
import { InputError } from './errors.ts';
import { isId } from './input.ts';
import { lockList } from './lists.ts';
import { rankedList } from './rankings.ts';
import { assertStillOpen } from './topics.ts';

export type ArenaItem = {
	id: string;
	name: string;
	subtitle: string;
	posterPath: string | null;
	source: Item['source'];
	/** 1 is the favourite across all groups. */
	rank: number;
	rankedAt: number;
};
export type ArenaList = Record<Bucket, ArenaItem[]>;

/** Which of the pair was preferred, going by their places when they were shown. */
export type Winner = 'higher' | 'lower' | 'tie';
const RESULTS = { lower: 'new', higher: 'existing', tie: 'tie' } as const;

export type Move = { itemId: string; name: string; from: number; to: number };
export type Answered = { kind: 'saved'; move: Move | null } | { kind: 'stale' };

export async function arenaList(db: Db, userId: string, topic: Topic): Promise<ArenaList> {
	const list: ArenaList = { liked: [], fine: [], disliked: [] };
	for (const { item, bucket, rank, rankedAt } of await rankedList(db, userId, topic.id)) {
		list[bucket].push({
			id: item.id,
			name: item.name,
			subtitle: subtitle(topic.fields, item.fields),
			posterPath: item.posterPath,
			source: item.source,
			rank,
			rankedAt: rankedAt.getTime()
		});
	}
	return list;
}

const listOf = (userId: string, topicId: string) =>
	and(eq(rankings.userId, userId), eq(rankings.topicId, topicId));

/** The person's rankings of the topic, liked first and best first, with their exact dates. */
const readList = (tx: Db, userId: string, topicId: string) =>
	tx
		.select({
			id: rankings.id,
			itemId: rankings.itemId,
			bucket: rankings.bucket,
			position: rankings.position,
			rankedAt: sql<string>`${rankings.rankedAt}::text`
		})
		.from(rankings)
		.where(listOf(userId, topicId))
		.orderBy(asc(rankings.bucket), asc(rankings.position));

/** Changes whenever an item of the list comes, goes, moves or is ranked again. */
async function fingerprint(tx: Db, userId: string, topicId: string): Promise<string> {
	const [row] = await tx
		.select({
			print: sql<string>`md5(coalesce(string_agg(concat_ws(' ', ${rankings.itemId}, ${rankings.bucket},
				${rankings.position}, extract(epoch from ${rankings.rankedAt})), ',' order by ${rankings.itemId}), ''))`
		})
		.from(rankings)
		.where(listOf(userId, topicId));
	return row!.print;
}

type Row = Awaited<ReturnType<typeof readList>>[number];

/** Takes the item at `from` of a group to `to`; the rest keep their order. */
async function move(tx: Db, group: Row[], from: number, to: number): Promise<void> {
	if (from === to) return;
	const order = [...group];
	order.splice(to, 0, ...order.splice(from, 1));
	for (const [position, row] of order.entries()) {
		if (row !== group[position]) {
			await tx.update(rankings).set({ position }).where(eq(rankings.id, row.id));
		}
	}
}

const setRankedAt = (tx: Db, id: string, rankedAt: string) =>
	tx
		.update(rankings)
		.set({ rankedAt: sql`${rankedAt}::timestamptz` })
		.where(eq(rankings.id, id));

async function nameOf(tx: Db, itemId: string): Promise<string> {
	const [item] = await tx.select({ name: items.name }).from(items).where(eq(items.id, itemId));
	return item!.name;
}

/**
 * Saves one answer. Nothing is written, and the result is `stale`, unless both items are still in
 * that group in that order. `id` is made by the browser for the pair it shows, so that the same
 * answer sent twice counts once.
 */
export async function answerMatchup(
	db: Db,
	userId: string,
	topicId: string,
	input: { id: string; bucket: Bucket; higherId: string; lowerId: string; winner: Winner }
): Promise<Answered> {
	const { id, bucket, higherId, lowerId, winner } = input;
	if (
		![id, higherId, lowerId].every(isId) ||
		!BUCKETS.includes(bucket) ||
		!Object.hasOwn(RESULTS, winner)
	) {
		throw new InputError("That answer doesn't make sense.");
	}

	return db.transaction(async (tx) => {
		await lockList(tx, topicId, userId);

		const [given] = await tx.select().from(matchups).where(eq(matchups.id, id));
		if (given) {
			if (given.userId !== userId || given.arena?.topicId !== topicId) {
				throw new InputError("That answer doesn't make sense.");
			}
			const told = given.arena.move;
			return {
				kind: 'saved' as const,
				move: told && { itemId: given.itemId, name: await nameOf(tx, given.itemId), ...told }
			};
		}

		await assertStillOpen(tx, topicId);
		const list = await readList(tx, userId, topicId);
		const group = list.filter((row) => row.bucket === bucket);
		const above = group.findIndex((row) => row.itemId === higherId);
		const below = group.findIndex((row) => row.itemId === lowerId);
		if (above < 0 || below <= above) return { kind: 'stale' as const };
		const higher = group[above]!;
		const lower = group[below]!;

		const to = winner === 'lower' ? above : below;
		await move(tx, group, below, to);
		await tx
			.update(rankings)
			.set({ rankedAt: sql`now()` })
			.where(sql`${rankings.id} in (${higher.id}, ${lower.id})`);

		const before = list.indexOf(group[0]!);
		const moved = to === below ? null : { from: before + below + 1, to: before + to + 1 };
		await tx.insert(matchups).values({
			id,
			userId,
			itemId: lowerId,
			opponentId: higherId,
			result: RESULTS[winner],
			arena: {
				topicId,
				bucket,
				from: below,
				to,
				rankedAt: { item: lower.rankedAt, opponent: higher.rankedAt },
				after: await fingerprint(tx, userId, topicId),
				move: moved
			} satisfies ArenaRecord
		});
		return {
			kind: 'saved' as const,
			move: moved && { itemId: lowerId, name: await nameOf(tx, lowerId), ...moved }
		};
	});
}

/**
 * Takes an arena answer back: the order, both dates and its place in the history, all from what
 * was stored with it. Refused once the list has changed since; `gone` when there is no such answer.
 */
export async function undoMatchup(
	db: Db,
	userId: string,
	topicId: string,
	id: string
): Promise<{ kind: 'undone' | 'gone' }> {
	if (!isId(id)) return { kind: 'gone' };
	return db.transaction(async (tx) => {
		await lockList(tx, topicId, userId);
		const [given] = await tx
			.select()
			.from(matchups)
			.where(and(eq(matchups.id, id), eq(matchups.userId, userId)));
		const record = given?.arena;
		if (!given || record?.topicId !== topicId) return { kind: 'gone' as const };
		await assertStillOpen(tx, topicId);
		if ((await fingerprint(tx, userId, topicId)) !== record.after) {
			throw new InputError('Your list has changed since, so that answer can’t be undone.');
		}

		const group = (await readList(tx, userId, topicId)).filter(
			(row) => row.bucket === record.bucket
		);
		const lower = group.find((row) => row.itemId === given.itemId)!;
		const higher = group.find((row) => row.itemId === given.opponentId)!;
		await move(tx, group, record.to, record.from);
		await setRankedAt(tx, lower.id, record.rankedAt.item);
		await setRankedAt(tx, higher.id, record.rankedAt.opponent);
		await tx.delete(matchups).where(eq(matchups.id, id));
		return { kind: 'undone' as const };
	});
}
