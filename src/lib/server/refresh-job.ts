/** Keeps TMDB's data within its six months: shortly after the start, then daily. */
import type { Sql } from 'postgres';
import { getApiKey, withTmdb } from './connections.ts';
import type { Db } from './db/index.ts';
import { refreshFilms } from './sourced.ts';
import { describeError } from './log.ts';
import { TmdbError, type Tmdb } from './tmdb.ts';

/** Any fixed number works; every instance of the app must use the same one. */
export const REFRESH_LOCK = 1_623_421_608;

const DAY_MS = 86_400_000;

/** One run, unless another instance of the app is already at it. */
export async function refreshDueFilms(db: Db, now: Date, signal?: AbortSignal): Promise<void> {
	// The lock belongs to a connection, so one is set aside for as long as the run takes.
	const connection = await (db as Db & { $client: Sql }).$client.reserve();
	try {
		const [lock] = await connection`select pg_try_advisory_lock(${REFRESH_LOCK}) as held`;
		if (!lock?.held) return;
		try {
			await refreshFilms(db, await savedKeyClient(db, signal), now, { signal });
		} finally {
			await connection`select pg_advisory_unlock(${REFRESH_LOCK})`;
		}
	} finally {
		connection.release();
	}
}

/** Asks with whatever key is saved at that moment, noting on the connection how it went. */
async function savedKeyClient(db: Db, signal?: AbortSignal): Promise<Pick<Tmdb, 'film'> | null> {
	if (!(await getApiKey(db))) return null;
	return {
		async film(id) {
			const film = await withTmdb(db, (tmdb) => tmdb.film(id), { signal });
			// The key was removed during the run: nothing more can be asked.
			if (!film) throw new TmdbError('refused');
			return film;
		}
	};
}

export function startRefreshJob(
	db: Db,
	{ delayMs = 10_000, everyMs = DAY_MS }: { delayMs?: number; everyMs?: number } = {}
): { stop(): Promise<void> } {
	const stopping = new AbortController();
	let running = Promise.resolve();
	let timer: ReturnType<typeof setTimeout>;

	// The next run is set up once this one ends, so two never overlap. No timer of its own
	// keeps the process alive.
	const schedule = (wait: number) => {
		timer = setTimeout(() => {
			running = refreshDueFilms(db, new Date(), stopping.signal)
				.catch((error) => console.error(`Refreshing films failed: ${describeError(error)}`))
				.then(() => {
					if (!stopping.signal.aborted) schedule(everyMs);
				});
		}, wait);
		timer.unref();
	};
	schedule(delayMs);

	return {
		/** Gives up on a request under way and waits for the run to end. */
		async stop() {
			stopping.abort();
			clearTimeout(timer);
			await running;
		}
	};
}
