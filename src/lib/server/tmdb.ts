/**
 * The only code that talks to TMDB (https://developer.themoviedb.org).
 *
 * The short API key travels in the address, so no address is ever logged or put in an error,
 * and nothing thrown here carries the failure underneath it.
 */
import { z } from 'zod';

export type TmdbProblem = 'refused' | 'busy' | 'unavailable' | 'not-found';

const MESSAGES: Record<TmdbProblem, string> = {
	refused: 'TMDB refused the key.',
	busy: 'TMDB is busy.',
	unavailable: 'TMDB can’t be reached.',
	'not-found': 'TMDB has no such film.'
};

export class TmdbError extends Error {
	constructor(readonly problem: TmdbProblem) {
		super(MESSAGES[problem]);
		this.name = 'TmdbError';
	}
}

const TIMEOUT_MS = 5000;
const RESULTS = 8;
const LONGEST_PAUSE_MS = 60 * 60_000;

/** Until when TMDB asked to be left alone, shared by every client the app makes. */
const sharedPause = { until: 0 };

export type Film = {
	tmdbId: number;
	title: string;
	/** Only when it differs from the title. */
	originalTitle: string | null;
	year: number | null;
	posterPath: string | null;
};
export type FilmDetails = Film & { director: string | null };

/** Trimmed, without the NUL Postgres refuses, and no longer than a name or field can be. */
const tidy = (value: string) => [...value.replaceAll('\u0000', '').trim()].slice(0, 200).join('');
const words = z.string().transform(tidy);
const optional = words.nullish().catch(null);

const filmSchema = z.object({
	id: z.int().positive(),
	title: words.pipe(z.string().min(1)),
	original_title: optional,
	release_date: optional,
	// A plain file name on TMDB's image server, or nothing.
	poster_path: z
		.string()
		.regex(/^\/[\w-]+\.(jpg|jpeg|png)$/)
		.nullish()
		.catch(null),
	adult: z.boolean().optional().catch(undefined)
});

/** TMDB's documented answer to a key it won't take. */
const invalidKeySchema = z.object({ status_code: z.literal(7) });

const searchSchema = z.object({ results: z.array(z.unknown()) });

const creditsSchema = z.object({
	crew: z.array(z.object({ name: words, job: z.string() }).nullable().catch(null))
});

const detailsSchema = filmSchema.extend({ credits: creditsSchema.nullish().catch(null) });

function toFilm(raw: z.infer<typeof filmSchema>): Film {
	const year = /^(\d{4})-\d{2}-\d{2}$/.exec(raw.release_date ?? '')?.[1];
	return {
		tmdbId: raw.id,
		title: raw.title,
		originalTitle:
			raw.original_title && raw.original_title !== raw.title ? raw.original_title : null,
		year: year ? Number(year) : null,
		posterPath: raw.poster_path ?? null
	};
}

function parsed<T>(schema: z.ZodType<T>, body: unknown): T {
	const result = schema.safeParse(body);
	if (!result.success) throw new TmdbError('unavailable');
	return result.data;
}

/** Retry-After, as seconds or a date, in milliseconds from `now`. */
function retryAfter(header: string | null, now: number): number {
	if (!header) return 0;
	const seconds = Number(header);
	const wait = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - now;
	return wait > 0 ? Math.min(wait, LONGEST_PAUSE_MS) : 0;
}

/**
 * Where TMDB is. TMDB_TEST_BASE_URL is for tests only: it points the app at the stand-in in
 * tests/support/tmdb.ts. It is not a setting.
 */
const defaultBaseUrl = () => process.env.TMDB_TEST_BASE_URL || 'https://api.themoviedb.org';

export type Tmdb = ReturnType<typeof createTmdb>;

export function createTmdb({
	baseUrl = defaultBaseUrl(),
	key,
	fetch: request = fetch,
	timeoutMs = TIMEOUT_MS,
	signal: stop,
	now = Date.now,
	pause = sharedPause
}: {
	baseUrl?: string;
	key: string;
	fetch?: typeof fetch;
	timeoutMs?: number;
	/** Gives up on requests under way, when the app is stopping. */
	signal?: AbortSignal;
	now?: () => number;
	pause?: { until: number };
}) {
	async function get(path: string, query: Record<string, string> = {}): Promise<unknown> {
		if (now() < pause.until) throw new TmdbError('busy');
		const url = new URL(path, baseUrl);
		const headers: Record<string, string> = { accept: 'application/json' };
		for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
		// The long read access token is a JWT and goes in a header; the short key is a parameter.
		if (key.includes('.')) headers.authorization = `Bearer ${key}`;
		else url.searchParams.set('api_key', key);

		try {
			const timeout = AbortSignal.timeout(timeoutMs);
			const signal = stop ? AbortSignal.any([stop, timeout]) : timeout;
			const response = await request(url, { headers, signal });
			if (response.ok) return await response.json();
			// A firewall also answers 403, so only TMDB's own "invalid key" counts as one then.
			const invalidKey =
				response.status === 403 &&
				invalidKeySchema.safeParse(await response.json().catch(() => null)).success;
			if (!response.bodyUsed) await response.body?.cancel();
			if (response.status === 401 || invalidKey) throw new TmdbError('refused');
			if (response.status === 404) throw new TmdbError('not-found');
			if (response.status === 429) {
				pause.until = now() + retryAfter(response.headers.get('retry-after'), now());
				throw new TmdbError('busy');
			}
			throw new TmdbError('unavailable');
		} catch (error) {
			if (error instanceof TmdbError) throw error;
			throw new TmdbError('unavailable');
		}
	}

	return {
		/** Throws unless TMDB takes the key. */
		async check(): Promise<void> {
			await get('/3/authentication');
		},

		/** The first few films matching the words, with English titles and nothing for adults. */
		async search(query: string): Promise<Film[]> {
			const body = await get('/3/search/movie', {
				query,
				include_adult: 'false',
				language: 'en-US'
			});
			return parsed(searchSchema, body)
				.results.flatMap((entry) => {
					const film = filmSchema.safeParse(entry);
					return film.success && !film.data.adult ? [toFilm(film.data)] : [];
				})
				.slice(0, RESULTS);
		},

		async film(id: number): Promise<FilmDetails> {
			// It goes into the address, so only a whole positive number will do.
			if (!Number.isSafeInteger(id) || id <= 0) throw new TmdbError('not-found');
			const body = await get(`/3/movie/${id}`, {
				append_to_response: 'credits',
				language: 'en-US'
			});
			const raw = parsed(detailsSchema, body);
			const directors = (raw.credits?.crew ?? []).flatMap((person) =>
				person?.job === 'Director' && person.name ? [person.name] : []
			);
			return { ...toFilm(raw), director: tidy(directors.join(', ')) || null };
		}
	};
}
