/** What the screens need to know about each source. Safe to use in the browser. */
import type { SourceId } from './server/db/schema.ts';

export const SOURCE_INFO = {
	tmdb: {
		name: 'TMDB',
		things: 'films',
		image: 'poster',
		supplies: 'release year and director',
		/** How much is typed, and how long a pause, before it is asked. */
		minLength: 2,
		pauseMs: 250
	},
	openlibrary: {
		name: 'Open Library',
		things: 'books',
		image: 'cover',
		supplies: 'author and first published year',
		minLength: 3,
		pauseMs: 600
	}
} as const satisfies Record<SourceId, unknown>;

/** Where the browser loads a poster or cover from, at a size near the one shown. */
export function imageUrl(source: SourceId, path: string, width: number): string {
	if (source === 'openlibrary') {
		const size = width <= 46 ? 'S' : 'M';
		return `https://covers.openlibrary.org/b/id/${path}-${size}.jpg?default=false`;
	}
	// The smallest size TMDB serves that is still sharp on a dense screen.
	const size = width <= 46 ? 'w92' : width <= 92 ? 'w185' : 'w342';
	return `https://image.tmdb.org/t/p/${size}${path}`;
}
