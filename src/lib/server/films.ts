/**
 * Items that are films on TMDB. A linked item is an ordinary item with a source id, so ranking,
 * lists and compare treat it like any other. Requests to TMDB are made before a transaction
 * starts, never inside one.
 */
import { and, asc, eq, isNotNull, lt, sql } from 'drizzle-orm';
import { createLimiter } from './auth/rate-limit.ts';
import { getConnection, withTmdb } from './connections.ts';
import type { Db } from './db/index.ts';
import { items, type FieldValues, type Item, type Topic } from './db/schema.ts';
import { InputError, NotFound } from './errors.ts';
import { findExact, getItem, nameKey } from './items.ts';
import { describeError } from './log.ts';
import { TmdbError, type Film, type FilmDetails, type Tmdb, type TmdbProblem } from './tmdb.ts';
import { assertOpen, assertStillOpen, getTopic } from './topics.ts';

/** Searches, not requests to the app: each one is passed on to TMDB. */
export const searches = createLimiter({ max: 40, windowMs: 10_000 });

const SEARCH_PROBLEMS: Record<TmdbProblem, string> = {
	refused: 'TMDB refused the app’s key. An admin can check it under Connections.',
	busy: 'TMDB is busy. Try again in a moment.',
	unavailable: 'TMDB can’t be reached right now.',
	'not-found': 'TMDB can’t be reached right now.'
};

export type SearchAnswer = { results: Film[]; problem: string | null };

export const canSearch = async (db: Db, topic: Topic): Promise<boolean> =>
	topic.source === 'tmdb' && !topic.archived && Boolean(await getConnection(db));

/** Films matching the words. A problem at TMDB is a line to show, never an error. */
export async function searchFilms(db: Db, query: string): Promise<SearchAnswer> {
	// Characters, not UTF-16 units, so an emoji is never cut in half.
	const words = [...query.trim()].slice(0, 200).join('');
	if ([...words].length < 2) return { results: [], problem: null };
	try {
		return { results: (await withTmdb(db, (t) => t.search(words))) ?? [], problem: null };
	} catch (error) {
		if (!(error instanceof TmdbError)) throw error;
		return { results: [], problem: SEARCH_PROBLEMS[error.problem] };
	}
}

/** The ids of the films a topic already has. */
export async function linkedIds(db: Db, topicId: string): Promise<Set<number>> {
	const rows = await db
		.select({ sourceId: items.sourceId })
		.from(items)
		.where(and(eq(items.topicId, topicId), isNotNull(items.sourceId)));
	return new Set(rows.map((row) => Number(row.sourceId)));
}

/** A film's own page, with what went wrong said for the person adding or linking it. */
async function fetchFilm(db: Db, tmdbId: number): Promise<FilmDetails> {
	let film: FilmDetails | null;
	try {
		film = await withTmdb(db, (t: Tmdb) => t.film(tmdbId));
	} catch (error) {
		if (!(error instanceof TmdbError)) throw error;
		if (error.problem === 'not-found') throw new InputError('TMDB has no such film.');
		throw new InputError(
			`${SEARCH_PROBLEMS[error.problem]} You can add it by hand and link it later.`
		);
	}
	if (!film) throw new InputError('TMDB isn’t set up, so add it by hand.');
	return film;
}

/**
 * What an item takes from its film. What TMDB has replaces what was there, and what a person had
 * typed is set aside. When TMDB withdraws a value, the typed one comes back, or the field is left
 * empty. A field the topic no longer shows is kept up to date all the same.
 */
export function filmValues(
	topic: Topic,
	film: FilmDetails,
	stored: Pick<Item, 'fields' | 'sourceFields' | 'typedFields'>,
	now: Date
) {
	const fields: FieldValues = { ...stored.fields };
	const typed: FieldValues = { ...stored.typedFields };
	const sourceFields: string[] = [];
	for (const [key, value] of [
		['year', film.year],
		['director', film.director]
	] as const) {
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
		posterPath: film.posterPath,
		originalTitle: film.originalTitle,
		refreshedAt: now
	};
}

function assertTakesFilms(topic: Topic): void {
	assertOpen(topic);
	if (topic.source !== 'tmdb') throw new InputError('This topic doesn’t take films from TMDB.');
}

/** Held until the transaction ends, so that one film becomes one item. */
const lockFilm = (tx: Db, topicId: string, tmdbId: number) =>
	tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`film:${topicId}:${tmdbId}`}))`);

async function findLinked(db: Db, topicId: string, tmdbId: number): Promise<Item | undefined> {
	if (!Number.isSafeInteger(tmdbId)) return undefined;
	const [item] = await db
		.select()
		.from(items)
		.where(
			and(eq(items.topicId, topicId), eq(items.source, 'tmdb'), eq(items.sourceId, `${tmdbId}`))
		);
	return item;
}

export type AddFilm =
	| { kind: 'created' | 'existing'; item: Item }
	/** Hand-typed items have this film's name: is it one of them? */
	| { kind: 'ask'; matches: Item[] };

export async function addFromTmdb(
	db: Db,
	userId: string,
	topicId: string,
	tmdbId: number,
	{ confirmedNew = false } = {}
): Promise<AddFilm> {
	const topic = await getTopic(db, topicId);
	assertTakesFilms(topic);
	// Somebody's film is everybody's, and needs no request to TMDB.
	const known = await findLinked(db, topic.id, tmdbId);
	if (known) return { kind: 'existing', item: known };
	const film = await fetchFilm(db, tmdbId);
	const key = nameKey(film.title);

	return db.transaction(async (tx) => {
		await lockFilm(tx, topic.id, film.tmdbId);
		// The same lock as adding by hand, so both see each other's item.
		await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`item:${topic.id}:${key}`}))`);
		await assertStillOpen(tx, topic.id);
		// Read again now that it is held: TMDB may have been turned off while we waited.
		const held = await getTopic(tx, topic.id);
		assertTakesFilms(held);
		const linked = await findLinked(tx, topic.id, film.tmdbId);
		if (linked) return { kind: 'existing' as const, item: linked };
		if (!confirmedNew) {
			const matches = (await findExact(tx, topic.id, film.title)).filter((item) => !item.source);
			if (matches.length) return { kind: 'ask' as const, matches };
		}
		const [item] = await tx
			.insert(items)
			.values({
				topicId: topic.id,
				name: film.title,
				nameKey: key,
				createdBy: userId,
				source: 'tmdb',
				sourceId: `${film.tmdbId}`,
				...filmValues(held, film, { fields: {}, sourceFields: null, typedFields: null }, new Date())
			})
			.returning();
		return { kind: 'created' as const, item: item! };
	});
}

function alreadyOn(other: Item): InputError {
	return new InputError(`That film is already on “${other.name}”, so nothing was changed.`);
}

function assertUnlinked(item: Item, tmdbId: number): void {
	if (item.source && item.sourceId !== `${tmdbId}`) {
		throw new InputError('This is already linked to a film. Unlink it first.');
	}
}

/** Makes an item that is already there the film: its name, rankings and notes stay. */
export async function linkItem(db: Db, itemId: string, tmdbId: number): Promise<Item> {
	const item = await getItem(db, itemId);
	const topic = await getTopic(db, item.topicId);
	assertTakesFilms(topic);
	assertUnlinked(item, tmdbId);
	const other = await findLinked(db, topic.id, tmdbId);
	if (other && other.id !== item.id) throw alreadyOn(other);
	const film = await fetchFilm(db, tmdbId);

	return db.transaction(async (tx) => {
		await lockFilm(tx, topic.id, film.tmdbId);
		await assertStillOpen(tx, topic.id);
		const held = await getTopic(tx, topic.id);
		assertTakesFilms(held);
		const taken = await findLinked(tx, topic.id, film.tmdbId);
		if (taken && taken.id !== item.id) throw alreadyOn(taken);
		const [stored] = await tx.select().from(items).where(eq(items.id, item.id)).for('update');
		if (!stored) throw new NotFound('No such item.');
		assertUnlinked(stored, film.tmdbId);
		const [linked] = await tx
			.update(items)
			.set({
				source: 'tmdb',
				sourceId: `${film.tmdbId}`,
				...filmValues(held, film, stored, new Date())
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
		// It may have been unlinked, or linked to another film, while TMDB was answering.
		if (stored?.sourceId !== item.sourceId) return;
		await tx
			.update(items)
			.set(filmValues(topic, film, stored, now))
			.where(eq(items.id, item.id));
	});
}
