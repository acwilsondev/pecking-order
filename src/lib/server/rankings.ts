import { and, asc, eq, gte, ne, sql } from 'drizzle-orm';
import {
	answer,
	BUCKETS,
	opponentIndex,
	start,
	type Bucket,
	type Result
} from '../ranking/engine.ts';
import { score, SCORES_VISIBLE_FROM } from '../ranking/score.ts';
import type { Db } from './db/index.ts';
import { items, matchups, rankings, users, wants, type Item } from './db/schema.ts';
import { InputError, NotFound } from './errors.ts';
import { cleanText } from './input.ts';
import { getItem } from './items.ts';
import { lockList, renumber } from './lists.ts';
import { assertOpen, assertStillOpen, getTopic } from './topics.ts';

export type Answer = { opponentId: string; result: Result };

export type RankedEntry = {
	item: Item;
	bucket: Bucket;
	/** 1 is the favourite across all buckets. */
	rank: number;
	/** Null until the list is long enough for scores to mean something. */
	score: number | null;
	note: string;
	doneOn: string | null;
	/** When it was last ranked, which is not when the person went or watched. */
	rankedAt: Date;
};

/** Somebody else's entry, as a page may send it: when they ranked it stays with the server. */
export type OthersEntry = Omit<RankedEntry, 'rankedAt'>;

export function undated<T extends RankedEntry>(entry: T): Omit<T, 'rankedAt'> {
	const rest: Omit<T, 'rankedAt'> & { rankedAt?: Date } = { ...entry };
	delete rest.rankedAt;
	return rest;
}

const RESULTS: readonly Result[] = ['new', 'existing', 'tie'];

function cleanNote(note: string): string {
	return cleanText(note, 'The note', 2000, { optional: true });
}

function cleanDate(date: string | null): string | null {
	if (!date) return null;
	const parsed = new Date(`${date}T00:00:00Z`);
	// The round trip rejects dates such as 30 February, which Date would roll over.
	if (
		!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
		date < '0001' ||
		Number.isNaN(parsed.getTime()) ||
		parsed.toISOString().slice(0, 10) !== date
	) {
		throw new InputError("That date doesn't exist.");
	}
	return date;
}

/** The items of one bucket, best first. */
export async function bucketOrder(
	db: Db,
	userId: string,
	topicId: string,
	bucket: Bucket,
	excludeItemId?: string
): Promise<Item[]> {
	const rows = await db
		.select({ item: items })
		.from(rankings)
		.innerJoin(items, eq(items.id, rankings.itemId))
		.where(
			and(
				eq(rankings.userId, userId),
				eq(rankings.topicId, topicId),
				eq(rankings.bucket, bucket),
				excludeItemId ? ne(rankings.itemId, excludeItemId) : undefined
			)
		)
		.orderBy(asc(rankings.position));
	return rows.map((row) => row.item);
}

const mine = (userId: string, itemId: string) =>
	and(eq(rankings.userId, userId), eq(rankings.itemId, itemId));

/** The item and its topic, refused when the topic is archived. */
async function openItem(db: Db, itemId: string): Promise<Item> {
	const item = await getItem(db, itemId);
	assertOpen(await getTopic(db, item.topicId));
	return item;
}

/**
 * Places an item from the matchup answers. The answers are replayed against the list as it is
 * now: if they no longer fit it, nothing is written and the result is `stale`.
 */
export async function saveRanking(
	db: Db,
	userId: string,
	input: {
		itemId: string;
		bucket: Bucket;
		answers: Answer[];
		/** Left out, the note and date of an earlier ranking stay. */
		note?: string;
		doneOn?: string | null;
	}
): Promise<{ kind: 'saved' } | { kind: 'stale' }> {
	const { bucket, answers } = input;
	if (!BUCKETS.includes(bucket)) throw new InputError('Say how it was first.');
	if (!Array.isArray(answers) || !answers.every((a) => RESULTS.includes(a?.result))) {
		throw new InputError("Those answers don't make sense.");
	}
	const note = input.note === undefined ? undefined : cleanNote(input.note);
	const doneOn = input.doneOn === undefined ? undefined : cleanDate(input.doneOn);
	const { id: itemId, topicId } = await openItem(db, input.itemId);

	return db.transaction(async (tx) => {
		await lockList(tx, topicId, userId);
		// It may have been archived or deleted while we waited for the lock.
		await assertStillOpen(tx, topicId);
		await getItem(tx, itemId);

		const order = await bucketOrder(tx, userId, topicId, bucket, itemId);
		let placement = start(order.length);
		for (const given of answers) {
			const index = opponentIndex(placement);
			if (index === null || order[index]?.id !== given.opponentId)
				return { kind: 'stale' as const };
			placement = answer(placement, given.result);
		}
		if (opponentIndex(placement) !== null) return { kind: 'stale' as const };

		const [old] = await tx.delete(rankings).where(mine(userId, itemId)).returning();
		if (old) await renumber(tx, userId, topicId, old.bucket);
		await tx
			.update(rankings)
			.set({ position: sql`${rankings.position} + 1` })
			.where(
				and(
					eq(rankings.userId, userId),
					eq(rankings.topicId, topicId),
					eq(rankings.bucket, bucket),
					gte(rankings.position, placement.lo)
				)
			);
		await tx.insert(rankings).values({
			userId,
			topicId,
			itemId,
			bucket,
			position: placement.lo,
			note: note ?? old?.note ?? '',
			doneOn: doneOn === undefined ? (old?.doneOn ?? null) : doneOn,
			createdAt: old?.createdAt
		});
		if (answers.length) {
			await tx.insert(matchups).values(
				// Named one by one: the answers come from the browser.
				answers.map(({ opponentId, result }) => ({ userId, itemId, opponentId, result }))
			);
		}
		await tx.delete(wants).where(and(eq(wants.userId, userId), eq(wants.itemId, itemId)));
		return { kind: 'saved' as const };
	});
}

export async function updateRankingDetails(
	db: Db,
	userId: string,
	itemId: string,
	details: { note: string; doneOn: string | null }
): Promise<void> {
	const note = cleanNote(details.note);
	const doneOn = cleanDate(details.doneOn);
	const { topicId } = await openItem(db, itemId);
	const updated = await db.transaction(async (tx) => {
		await assertStillOpen(tx, topicId);
		return tx
			.update(rankings)
			.set({ note, doneOn, updatedAt: new Date() })
			.where(mine(userId, itemId))
			.returning({ id: rankings.id });
	});
	if (!updated.length) throw new NotFound("You haven't ranked this.");
}

export async function removeRanking(db: Db, userId: string, itemId: string): Promise<void> {
	const { topicId } = await openItem(db, itemId);
	await db.transaction(async (tx) => {
		await lockList(tx, topicId, userId);
		await assertStillOpen(tx, topicId);
		const [old] = await tx.delete(rankings).where(mine(userId, itemId)).returning();
		if (old) await renumber(tx, userId, topicId, old.bucket);
	});
}

/** A user's ranked items in a topic: liked, then fine, then disliked. */
export async function rankedList(db: Db, userId: string, topicId: string): Promise<RankedEntry[]> {
	const rows = await db
		.select({ item: items, ranking: rankings })
		.from(rankings)
		.innerJoin(items, eq(items.id, rankings.itemId))
		.where(and(eq(rankings.userId, userId), eq(rankings.topicId, topicId)))
		// The bucket enum is declared best first, so it sorts that way.
		.orderBy(asc(rankings.bucket), asc(rankings.position));

	const sizes = Map.groupBy(rows, (row) => row.ranking.bucket);
	const visible = rows.length >= SCORES_VISIBLE_FROM;
	return rows.map(({ item, ranking }, i) => ({
		item,
		bucket: ranking.bucket,
		rank: i + 1,
		score: visible
			? score(ranking.bucket, ranking.position, sizes.get(ranking.bucket)!.length)
			: null,
		note: ranking.note,
		doneOn: ranking.doneOn,
		rankedAt: ranking.rankedAt
	}));
}

/** What somebody already has of an item. Nothing at all has no state. */
export type ItemState = { kind: 'want' } | { kind: 'rated'; bucket: Bucket; score: number | null };

/**
 * The reader's own state for each of these items, whatever their topics, in one query: for cards
 * of what somebody else rated.
 */
export async function itemStates(
	db: Db,
	userId: string,
	itemIds: string[]
): Promise<Map<string, ItemState>> {
	if (!itemIds.length) return new Map();
	type Row = {
		item_id: string;
		bucket: Bucket | null;
		position: number;
		size: number;
		total: number;
	};
	// A score depends on the whole list, so it is counted before the items asked for are picked.
	const rows = await db.execute<Row>(sql`
		with mine as (
			select item_id, bucket, position,
				(count(*) over (partition by topic_id, bucket))::int as size,
				(count(*) over (partition by topic_id))::int as total
			from rankings where user_id = ${userId}
		)
		select item_id, bucket, position, size, total from mine where item_id in ${itemIds}
		union all
		select item_id, null, 0, 0, 0 from wants where user_id = ${userId} and item_id in ${itemIds}
	`);
	return new Map(
		rows.map(({ item_id, bucket, position, size, total }): [string, ItemState] => [
			item_id,
			bucket
				? {
						kind: 'rated',
						bucket,
						score: total >= SCORES_VISIBLE_FROM ? score(bucket, position, size) : null
					}
				: { kind: 'want' }
		])
	);
}

/** The people who have ranked something in a topic, or one item, apart from `userId`. */
export function otherRankers(
	db: Db,
	userId: string,
	where: { topicId: string } | { itemId: string }
): Promise<{ id: string; displayName: string }[]> {
	return db
		.selectDistinct({ id: users.id, displayName: users.displayName })
		.from(rankings)
		.innerJoin(users, eq(users.id, rankings.userId))
		.where(
			and(
				ne(users.id, userId),
				'topicId' in where ? eq(rankings.topicId, where.topicId) : eq(rankings.itemId, where.itemId)
			)
		)
		.orderBy(asc(users.displayName));
}
