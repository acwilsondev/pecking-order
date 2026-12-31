import { and, desc, eq } from 'drizzle-orm';
import type { Db } from './db/index.ts';
import { items, rankings, wants, type Item } from './db/schema.ts';
import { NotFound } from './errors.ts';
import { getItem } from './items.ts';
import { lockList } from './lists.ts';
import { assertOpen, assertStillOpen, getTopic } from './topics.ts';

/** Saves an item for later. Something already ranked is not wanted any more, so it's left alone. */
export async function addWant(db: Db, userId: string, itemId: string): Promise<void> {
	const item = await getItem(db, itemId);
	assertOpen(await getTopic(db, item.topicId));
	await db.transaction(async (tx) => {
		await lockList(tx, item.topicId, userId);
		await assertStillOpen(tx, item.topicId);
		// It may have been deleted since it was looked up. The lock waits for a delete under way.
		const [still] = await tx
			.select({ id: items.id })
			.from(items)
			.where(eq(items.id, item.id))
			.for('key share');
		if (!still) throw new NotFound('No such item.');
		const [ranked] = await tx
			.select({ id: rankings.id })
			.from(rankings)
			.where(and(eq(rankings.userId, userId), eq(rankings.itemId, item.id)));
		if (!ranked) {
			await tx.insert(wants).values({ userId, itemId: item.id }).onConflictDoNothing();
		}
	});
}

export async function removeWant(db: Db, userId: string, itemId: string): Promise<void> {
	const item = await getItem(db, itemId);
	assertOpen(await getTopic(db, item.topicId));
	await db.transaction(async (tx) => {
		await assertStillOpen(tx, item.topicId);
		await tx.delete(wants).where(and(eq(wants.userId, userId), eq(wants.itemId, item.id)));
	});
}

/** Newest first. */
export async function wantList(db: Db, userId: string, topicId: string): Promise<Item[]> {
	const rows = await db
		.select({ item: items })
		.from(wants)
		.innerJoin(items, eq(items.id, wants.itemId))
		.where(and(eq(wants.userId, userId), eq(items.topicId, topicId)))
		.orderBy(desc(wants.createdAt));
	return rows.map((row) => row.item);
}
