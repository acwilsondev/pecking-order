/**
 * Items linked to something elsewhere, such as a film on TMDB. A linked item is an ordinary item
 * with a source id, so ranking, lists and compare treat it like any other. Requests to a source are
 * made before a transaction starts, never inside one.
 */
import { and, asc, eq, lt, sql } from 'drizzle-orm';
import { createLimiter } from './auth/rate-limit.ts';
import { getConnection, withTmdb } from './connections.ts';
import type { Db } from './db/index.ts';
import { items, type FieldValues, type Item, type SourceId, type Topic } from './db/schema.ts';
import { InputError, NotFound } from './errors.ts';
import { findExact, getItem, nameKey } from './items.ts';
import { describeError } from './log.ts';
import { filmDetails, SOURCES, TMDB_PROBLEMS, type Details } from './sources.ts';
import { TmdbError, type Film, type Tmdb } from './tmdb.ts';
import { assertOpen, assertStillOpen, getTopic } from './topics.ts';

/** Searches, not requests to the app: each one is passed on to TMDB. */
export const searches = createLimiter({ max: 40, windowMs: 10_000 });

export type SearchAnswer = { results: Film[]; problem: string | null };

export const canSearch = async (db: Db, topic: Topic): Promise<boolean> =>
	!topic.archived &&
	// Only TMDB needs a key.
	(topic.source === 'openlibrary' || (topic.source === 'tmdb' && Boolean(await getConnection(db))));

/** Films matching the words. A problem at TMDB is a line to show, never an error. */
export async function searchFilms(db: Db, query: string): Promise<SearchAnswer> {
	// Characters, not UTF-16 units, so an emoji is never cut in half.
	const words = [...query.trim()].slice(0, 200).join('');
	if ([...words].length < 2) return { results: [], problem: null };
	try {
		return { results: (await withTmdb(db, (t) => t.search(words))) ?? [], problem: null };
	} catch (error) {
		if (!(error instanceof TmdbError)) throw error;
		return { results: [], problem: TMDB_PROBLEMS[error.problem] };
	}
}

/** The ids a topic already has from one source. */
export async function linkedIds(db: Db, topicId: string, source: SourceId): Promise<Set<string>> {
	const rows = await db
		.select({ sourceId: items.sourceId })
		.from(items)
		.where(and(eq(items.topicId, topicId), eq(items.source, source)));
	return new Set(rows.map((row) => row.sourceId!));
}

/**
 * What an item takes from its source. What the source has replaces what was there, and what a
 * person had typed is set aside. When the source withdraws a value, the typed one comes back, or
 * the field is left empty. A field the topic no longer shows is kept up to date all the same.
 */
export function sourceValues(
	topic: Topic,
	details: Details,
	stored: Pick<Item, 'fields' | 'sourceFields' | 'typedFields'>,
	now: Date
) {
	const fields: FieldValues = { ...stored.fields };
	const typed: FieldValues = { ...stored.typedFields };
	const sourceFields: string[] = [];
	for (const [key, value] of Object.entries(details.values)) {
		const type = topic.fields.find((f) => f.key === key)?.type;
		const supplied = stored.sourceFields?.includes(key);
		if (value !== null) {
			const theirs = fields[key];
			if (!supplied && theirs !== undefined) typed[key] = theirs;
			fields[key] = type === 'text' ? String(value) : value;
			sourceFields.push(key);
		} else if (supplied) {
			const theirs = typed[key];
			if (theirs === undefined) delete fields[key];
			else fields[key] = theirs;
			delete typed[key];
		}
	}
	return {
		fields,
		sourceFields,
		typedFields: Object.keys(typed).length ? typed : null,
		posterPath: details.posterPath,
		originalTitle: details.originalTitle,
		refreshedAt: now
	};
}

function sourceOf(topic: Topic): SourceId {
	assertOpen(topic);
	if (!topic.source) throw new InputError('This topic has no source to add from.');
	return topic.source;
}

/** The topic's source again, once a lock is held: it may have been changed while we waited. */
async function assertStillFrom(tx: Db, topicId: string, source: SourceId): Promise<Topic> {
	const held = await getTopic(tx, topicId);
	if (sourceOf(held) !== source) {
		throw new InputError('This topic’s source has just changed. Try again.');
	}
	return held;
}

/** Held until the transaction ends, so that one film or book becomes one item. */
const lockSource = (tx: Db, topicId: string, source: SourceId, sourceId: string) =>
	tx.execute(
		sql`select pg_advisory_xact_lock(hashtext(${`source:${topicId}:${source}:${sourceId}`}))`
	);

async function findLinked(
	db: Db,
	topicId: string,
	source: SourceId,
	sourceId: string
): Promise<Item | undefined> {
	// Postgres refuses a NUL, and no id has one.
	if (sourceId.includes('\u0000')) return undefined;
	const [item] = await db
		.select()
		.from(items)
		.where(and(eq(items.topicId, topicId), eq(items.source, source), eq(items.sourceId, sourceId)));
	return item;
}

export type AddFromSource =
	| { kind: 'created' | 'existing'; item: Item }
	/** Hand-typed items have this name: is it one of them? */
	| { kind: 'ask'; matches: Item[] };

export async function addFromSource(
	db: Db,
	userId: string,
	topicId: string,
	id: string | number,
	{ confirmedNew = false } = {}
): Promise<AddFromSource> {
	const topic = await getTopic(db, topicId);
	const source = sourceOf(topic);
	// Somebody's film is everybody's, and needs no request to the source.
	const known = await findLinked(db, topic.id, source, `${id}`);
	if (known) return { kind: 'existing', item: known };
	const details = await SOURCES[source].get(db, `${id}`);
	const key = nameKey(details.title);

	return db.transaction(async (tx) => {
		await lockSource(tx, topic.id, source, details.sourceId);
		// The same lock as adding by hand, so both see each other's item.
		await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`item:${topic.id}:${key}`}))`);
		await assertStillOpen(tx, topic.id);
		const held = await assertStillFrom(tx, topic.id, source);
		const linked = await findLinked(tx, topic.id, source, details.sourceId);
		if (linked) return { kind: 'existing' as const, item: linked };
		if (!confirmedNew) {
			const matches = (await findExact(tx, topic.id, details.title)).filter((item) => !item.source);
			if (matches.length) return { kind: 'ask' as const, matches };
		}
		const [item] = await tx
			.insert(items)
			.values({
				topicId: topic.id,
				name: details.title,
				nameKey: key,
				createdBy: userId,
				source,
				sourceId: details.sourceId,
				...sourceValues(
					held,
					details,
					{ fields: {}, sourceFields: null, typedFields: null },
					new Date()
				)
			})
			.returning();
		return { kind: 'created' as const, item: item! };
	});
}

function alreadyOn(source: SourceId, other: Item): InputError {
	const { thing } = SOURCES[source];
	return new InputError(`That ${thing} is already on “${other.name}”, so nothing was changed.`);
}

function assertUnlinked(item: Item, source: SourceId, sourceId: string): void {
	if (item.source && (item.source !== source || item.sourceId !== sourceId)) {
		throw new InputError(
			`This is already linked to a ${SOURCES[item.source].thing}. Unlink it first.`
		);
	}
}

/** Links an item that is already there: its name, rankings and notes stay. */
export async function linkItem(db: Db, itemId: string, id: string | number): Promise<Item> {
	const item = await getItem(db, itemId);
	const topic = await getTopic(db, item.topicId);
	const source = sourceOf(topic);
	assertUnlinked(item, source, `${id}`);
	const other = await findLinked(db, topic.id, source, `${id}`);
	if (other && other.id !== item.id) throw alreadyOn(source, other);
	const details = await SOURCES[source].get(db, `${id}`);

	return db.transaction(async (tx) => {
		await lockSource(tx, topic.id, source, details.sourceId);
		await assertStillOpen(tx, topic.id);
		const held = await assertStillFrom(tx, topic.id, source);
		const taken = await findLinked(tx, topic.id, source, details.sourceId);
		if (taken && taken.id !== item.id) throw alreadyOn(source, taken);
		const [stored] = await tx.select().from(items).where(eq(items.id, item.id)).for('update');
		if (!stored) throw new NotFound('No such item.');
		assertUnlinked(stored, source, details.sourceId);
		const [linked] = await tx
			.update(items)
			.set({
				source,
				sourceId: details.sourceId,
				...sourceValues(held, details, stored, new Date())
			})
			.where(eq(items.id, item.id))
			.returning();
		return linked!;
	});
}

/** The columns of an item that is no longer linked. */
export const UNLINKED = {
	source: null,
	sourceId: null,
	posterPath: null,
	originalTitle: null,
	refreshedAt: null,
	sourceFields: null,
	typedFields: null
};

/**
 * An item's fields without what TMDB supplied, and with what a person had typed put back. The
 * right-hand sides of an update see the row as it was.
 */
const ownFields = () =>
	sql`(${items.fields} - coalesce(${items.sourceFields}, '{}')) || coalesce(${items.typedFields}, '{}'::jsonb)`;

/** TMDB's year and director go with the film; what was typed comes back. */
export async function unlinkItem(db: Db, itemId: string): Promise<Item> {
	const item = await getItem(db, itemId);
	const topic = await getTopic(db, item.topicId);
	assertOpen(topic);
	const [unlinked] = await db.transaction(async (tx) => {
		await assertStillOpen(tx, topic.id);
		return tx
			.update(items)
			.set({ ...UNLINKED, fields: ownFields() })
			.where(eq(items.id, item.id))
			.returning();
	});
	if (!unlinked) throw new NotFound('No such item.');
	return unlinked;
}

const DAY_MS = 86_400_000;
/** TMDB's terms allow keeping its data six months at most. */
const REFRESH_AFTER_DAYS = 150;
const CLEAR_AFTER_DAYS = 175;

/**
 * Fetches films not refreshed for 150 days again, one at a time, then takes TMDB's data off
 * whatever is still older than 175 days. Names, rankings, notes and what people typed stay. Without a
 * client, only the clearing happens.
 */
export async function refreshFilms(
	db: Db,
	tmdb: Pick<Tmdb, 'film'> | null,
	now: Date,
	{ signal }: { signal?: AbortSignal } = {}
): Promise<void> {
	const daysAgo = (days: number) => new Date(now.getTime() - days * DAY_MS);
	const linkedBefore = (days: number) =>
		and(eq(items.source, 'tmdb'), lt(items.refreshedAt, daysAgo(days)));

	if (tmdb) {
		const due = await db
			.select({ id: items.id, topicId: items.topicId, sourceId: items.sourceId })
			.from(items)
			.where(linkedBefore(REFRESH_AFTER_DAYS))
			.orderBy(asc(items.refreshedAt));
		for (const item of due) {
			if (signal?.aborted) return;
			try {
				await refreshOne(db, tmdb, item, now);
			} catch (error) {
				if (!(error instanceof TmdbError)) {
					console.error(`Refreshing a film failed: ${describeError(error)}`);
				} else if (error.problem === 'refused' || error.problem === 'busy') break;
			}
		}
	}
	if (signal?.aborted) return;
	await db
		.update(items)
		.set({ ...UNLINKED, fields: ownFields() })
		.where(linkedBefore(CLEAR_AFTER_DAYS));
}

async function refreshOne(
	db: Db,
	tmdb: Pick<Tmdb, 'film'>,
	item: { id: string; topicId: string; sourceId: string | null },
	now: Date
): Promise<void> {
	const film = await tmdb.film(Number(item.sourceId));
	const topic = await getTopic(db, item.topicId);
	await db.transaction(async (tx) => {
		const [stored] = await tx.select().from(items).where(eq(items.id, item.id)).for('update');
		// It may have been unlinked, or linked to something else, while TMDB was answering.
		if (stored?.source !== 'tmdb' || stored.sourceId !== item.sourceId) return;
		await tx
			.update(items)
			.set(sourceValues(topic, filmDetails(film), stored, now))
			.where(eq(items.id, item.id));
	});
}
