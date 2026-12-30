/** Puts items and rankings straight into a test's database, through the app's own services. */
import { eq } from 'drizzle-orm';
import { answer, opponentIndex, start, type Bucket } from '#lib/ranking/engine.ts';
import { createUser } from '#lib/server/auth/users.ts';
import type { Db } from '#lib/server/db/index.ts';
import { topics, type Item, type Topic, type User } from '#lib/server/db/schema.ts';
import { createItem } from '#lib/server/items.ts';
import { bucketOrder, saveRanking, type Answer } from '#lib/server/rankings.ts';
import { PASSWORD } from './app';

export async function topicBySlug(db: Db, slug: string): Promise<Topic> {
	const [topic] = await db.select().from(topics).where(eq(topics.slug, slug));
	return topic!;
}

export const person = (db: Db, username: string, displayName: string) =>
	createUser(db, { username, displayName, password: PASSWORD });

export async function seedItem(
	db: Db,
	user: User,
	name: string,
	fields: Record<string, string> = {},
	slug = 'restaurants'
): Promise<Item> {
	const topic = await topicBySlug(db, slug);
	const result = await createItem(db, user.id, {
		topicId: topic.id,
		name,
		fields,
		confirmedNew: true
	});
	if (result.kind !== 'created') throw new Error('not created');
	return result.item;
}

/** Ranks the item below everything already in its bucket. */
export async function seedRank(db: Db, user: User, item: Item, bucket: Bucket = 'liked') {
	const order = await bucketOrder(db, user.id, item.topicId, bucket, item.id);
	const answers: Answer[] = [];
	let placement = start(order.length);
	for (let i = opponentIndex(placement); i !== null; i = opponentIndex(placement)) {
		answers.push({ opponentId: order[i]!.id, result: 'existing' });
		placement = answer(placement, 'existing');
	}
	await saveRanking(db, user.id, { itemId: item.id, bucket, answers });
}
