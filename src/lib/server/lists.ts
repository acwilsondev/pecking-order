/** Locks and renumbering for ranked lists. A list is one user's bucket in one topic. */
import { sql } from 'drizzle-orm';
import type { Bucket } from '../ranking/engine.ts';
import type { Db } from './db/index.ts';

/**
 * Held by every change to someone's ranking of a topic. Changes by different users run side by
 * side; deleting an item, which edits many users' lists, waits for all of them.
 */
export async function lockList(tx: Db, topicId: string, userId: string): Promise<void> {
	await tx.execute(sql`select pg_advisory_xact_lock_shared(hashtext(${`topic:${topicId}`}))`);
	await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`list:${topicId}:${userId}`}))`);
}

export async function lockTopic(tx: Db, topicId: string): Promise<void> {
	await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`topic:${topicId}`}))`);
}

/** Closes any gaps, leaving positions 0..n-1. */
export async function renumber(
	tx: Db,
	userId: string,
	topicId: string,
	bucket: Bucket
): Promise<void> {
	await tx.execute(sql`
		update rankings set position = numbered.position
		from (
			select id, row_number() over (order by position, created_at) - 1 as position
			from rankings
			where user_id = ${userId} and topic_id = ${topicId} and bucket = ${bucket}
		) numbered
		where rankings.id = numbered.id and rankings.position <> numbered.position
	`);
}
