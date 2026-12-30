import type { Db } from './db/index.ts';
import type { Item } from './db/schema.ts';
import { rankedList, type RankedEntry } from './rankings.ts';

/** The items both users ranked in a topic, in the first user's order. */
export async function compare(
	db: Db,
	userA: string,
	userB: string,
	topicId: string
): Promise<{ item: Item; a: RankedEntry; b: RankedEntry }[]> {
	const [first, second] = await Promise.all([
		rankedList(db, userA, topicId),
		rankedList(db, userB, topicId)
	]);
	const theirs = new Map(second.map((entry) => [entry.item.id, entry]));
	return first.flatMap((a) => {
		const b = theirs.get(a.item.id);
		return b ? [{ item: a.item, a, b }] : [];
	});
}
