/** What the add box offers from the app's own items. */
import { and, eq, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { subtitle } from '../format.ts';
import type { Bucket } from '../ranking/engine.ts';
import { createGate } from './auth/gate.ts';
import { createLimiter } from './auth/rate-limit.ts';
import type { Db } from './db/index.ts';
import { items } from './db/schema.ts';
import { nameKey } from './items.ts';
import { rankedList } from './rankings.ts';
import { getTopic } from './topics.ts';
import { wantList } from './wants.ts';

export type Suggestion = {
	id: string;
	name: string;
	subtitle: string;
	posterPath: string | null;
	mine: { kind: 'ranked'; bucket: Bucket; score: number | null } | { kind: 'want' } | null;
};

const LIMIT = 8;
const LONGEST_QUERY = 200;

/** Per person. Typing, with its 250 ms pause, asks 40 times in 10 seconds at the very most. */
export const ownSearches = createLimiter({ max: 60, windowMs: 10_000 });
/**
 * Each search reads every name in the topic, so one person gets two database connections at a
 * time and the others stay free for everyone's pages and the health check. A search can briefly
 * use two connections, so that is up to four of them.
 */
export const ownSearchGate = createGate({ running: 2, waiting: 10 });

/** The query as names are keyed. Cut again: normalizing can make it many times longer. */
export const queryKey = (query: string): string =>
	[...nameKey(query)].slice(0, LONGEST_QUERY).join('');

/** Without accents and apostrophes. */
const fold = (text: SQLWrapper | string): SQL =>
	sql`regexp_replace(normalize(${text}, NFD), ${sql.raw(`'[\\u0300-\\u036f''’]'`)}, '', 'g')`;

/** Best first: names that start with the query, then contain it, then look like it. */
export async function suggestItems(
	db: Db,
	userId: string,
	topicId: string,
	query: string
): Promise<Suggestion[]> {
	// Postgres refuses a NUL, and no name has one.
	if (query.includes('\u0000')) return [];
	const cut = queryKey(query);
	const key = cut.replace(/[\p{M}'’]/gu, '');
	if (!key) return [];
	const topic = await getTopic(db, topicId);

	const name = fold(items.nameKey);
	const wanted = fold(cut);
	// Typed % _ and \ are letters to look for, not patterns.
	const escaped = sql`regexp_replace(${wanted}, ${sql.raw(`'([\\\\%_])'`)}, ${sql.raw(`'\\\\\\1'`)}, 'g')`;
	const starts = sql`${name} like ${escaped} || '%'`;
	const contains = sql`${name} like '%' || ${escaped} || '%'`;
	const similar = sql`${wanted} <% ${name}`;

	const rows = await db
		.select()
		.from(items)
		.where(and(eq(items.topicId, topic.id), sql`(${contains} or ${similar})`))
		.orderBy(
			sql`case when ${starts} then 0 when ${contains} then 1 else 2 end`,
			sql`word_similarity(${wanted}, ${name}) desc`,
			items.nameKey
		)
		.limit(LIMIT);
	if (!rows.length) return [];

	const [ranked, saved] = await Promise.all([
		rankedList(db, userId, topic.id),
		wantList(db, userId, topic.id)
	]);
	const rated = new Map(ranked.map((entry) => [entry.item.id, entry]));
	const wants = new Set(saved.map((item) => item.id));
	return rows.map((item) => {
		const entry = rated.get(item.id);
		return {
			id: item.id,
			name: item.name,
			subtitle: subtitle(topic.fields, item.fields),
			posterPath: topic.source ? item.posterPath : null,
			mine: entry
				? { kind: 'ranked', bucket: entry.bucket, score: entry.score }
				: wants.has(item.id)
					? { kind: 'want' }
					: null
		};
	});
}
