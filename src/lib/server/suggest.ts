/** What the add box offers from the app's own items. */
import { and, eq, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { subtitle } from '../format.ts';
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
	mine: { kind: 'ranked'; rank: number } | { kind: 'want' } | null;
};

const LIMIT = 8;

/** Without accents and apostrophes. The trigram index is built on this same expression. */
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
	const key = nameKey(query).replace(/[\p{M}'’]/gu, '');
	if (!key) return [];
	const topic = await getTopic(db, topicId);

	const name = fold(items.nameKey);
	const wanted = fold(nameKey(query));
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
	const ranks = new Map(ranked.map((entry) => [entry.item.id, entry.rank]));
	const wants = new Set(saved.map((item) => item.id));
	return rows.map((item) => {
		const rank = ranks.get(item.id);
		return {
			id: item.id,
			name: item.name,
			subtitle: subtitle(topic.fields, item.fields),
			posterPath: topic.source ? item.posterPath : null,
			mine: rank ? { kind: 'ranked', rank } : wants.has(item.id) ? { kind: 'want' } : null
		};
	});
}
