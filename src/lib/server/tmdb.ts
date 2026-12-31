/**
 * The only code that talks to TMDB (https://developer.themoviedb.org).
 *
 * The short API key travels in the address, so no address is ever logged or put in an error,
 * and nothing thrown here carries the failure underneath it.
 */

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
	timeoutMs = TIMEOUT_MS
}: {
	baseUrl?: string;
	key: string;
	fetch?: typeof fetch;
	timeoutMs?: number;
}) {
	async function get(path: string, query: Record<string, string> = {}): Promise<unknown> {
		const url = new URL(path, baseUrl);
		const headers: Record<string, string> = { accept: 'application/json' };
		for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
		// The long read access token is a JWT and goes in a header; the short key is a parameter.
		if (key.includes('.')) headers.authorization = `Bearer ${key}`;
		else url.searchParams.set('api_key', key);

		try {
			const response = await request(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
			if (response.ok) return await response.json();
			await response.body?.cancel();
			if (response.status === 401 || response.status === 403) throw new TmdbError('refused');
			if (response.status === 404) throw new TmdbError('not-found');
			if (response.status === 429) throw new TmdbError('busy');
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
		}
	};
}
