/**
 * The places an item can come from, and what differs between them. Searching joins this with the
 * routes that use it, and image addresses with the screens.
 */
import { withTmdb } from './connections.ts';
import type { Db } from './db/index.ts';
import type { FieldDef, SourceId } from './db/schema.ts';
import { InputError } from './errors.ts';
import { createOpenLibrary, OpenLibraryError, type OpenLibrary } from './openlibrary.ts';
import { TmdbError, type Tmdb, type TmdbProblem } from './tmdb.ts';

/** What an item takes from wherever it came from. */
export type Details = {
	sourceId: string;
	title: string;
	originalTitle: string | null;
	posterPath: string | null;
	/** One for each of the source's fields; null where it has none. */
	values: Record<string, string | number | null>;
};

export type Source = {
	/** What the source's things are called. */
	thing: string;
	/** The fields its details are kept in, under the topic's own field keys. */
	fields: FieldDef[];
	/** Says what went wrong as an `InputError`, fit to show the person adding or linking. */
	get(db: Db, sourceId: string): Promise<Details>;
};

export const TMDB_PROBLEMS: Record<TmdbProblem, string> = {
	refused: 'TMDB refused the app’s key. An admin can check it under Connections.',
	busy: 'TMDB is busy. Try again in a moment.',
	unavailable: 'TMDB can’t be reached right now.',
	'not-found': 'TMDB can’t be reached right now.'
};

export const filmDetails = (film: Awaited<ReturnType<Tmdb['film']>>): Details => ({
	sourceId: `${film.tmdbId}`,
	title: film.title,
	originalTitle: film.originalTitle,
	posterPath: film.posterPath,
	values: { year: film.year, director: film.director }
});

const tmdb: Source = {
	thing: 'film',
	fields: [
		{ key: 'year', label: 'Release year', type: 'number' },
		{ key: 'director', label: 'Director', type: 'text' }
	],
	async get(db, sourceId) {
		let film;
		try {
			film = await withTmdb(db, (client) => client.film(Number(sourceId)));
		} catch (error) {
			if (!(error instanceof TmdbError)) throw error;
			if (error.problem === 'not-found') throw new InputError('TMDB has no such film.');
			throw new InputError(
				`${TMDB_PROBLEMS[error.problem]} You can add it by hand and link it later.`
			);
		}
		if (!film) throw new InputError('TMDB isn’t set up, so add it by hand.');
		return filmDetails(film);
	}
};

export function openLibrarySource(client: () => OpenLibrary = createOpenLibrary): Source {
	return {
		thing: 'book',
		fields: [
			{ key: 'author', label: 'Author', type: 'text' },
			{ key: 'year', label: 'First published', type: 'number' }
		],
		async get(_db, sourceId) {
			try {
				const book = await client().book(sourceId);
				return {
					sourceId: book.id,
					title: book.title,
					originalTitle: book.originalTitle,
					posterPath: book.coverId === null ? null : `${book.coverId}`,
					values: { author: book.author, year: book.year }
				};
			} catch (error) {
				if (!(error instanceof OpenLibraryError)) throw error;
				if (error.problem === 'not-found') throw new InputError(error.message);
				throw new InputError(`${error.message} You can add it by hand and link it later.`);
			}
		}
	};
}

export const SOURCES: Record<SourceId, Source> = { tmdb, openlibrary: openLibrarySource() };
