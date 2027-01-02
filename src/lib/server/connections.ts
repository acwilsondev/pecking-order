/** Keys for outside services, set under Admin. A key never goes back to a browser. */
import { and, eq, ne } from 'drizzle-orm';
import type { Db } from './db/index.ts';
import { connections } from './db/schema.ts';
import { InputError } from './errors.ts';
import { createTmdb, TmdbError, type Tmdb, type TmdbProblem } from './tmdb.ts';

const TMDB = 'tmdb';

export type ConnectionStatus = 'ok' | 'refused' | 'unreachable';
export type Connection = { status: ConnectionStatus; lastFour: string; checkedAt: Date | null };

const isTmdb = eq(connections.provider, TMDB);

/** What may be shown about the connection: everything but the key. */
export async function getConnection(db: Db): Promise<Connection | null> {
	const [row] = await db.select().from(connections).where(isTmdb);
	return row
		? { status: row.status, lastFour: row.apiKey!.slice(-4), checkedAt: row.checkedAt }
		: null;
}

/** The key itself, for calling TMDB from the server. Never put it in page data or a log. */
export async function getApiKey(db: Db): Promise<string | null> {
	const [row] = await db.select({ apiKey: connections.apiKey }).from(connections).where(isTmdb);
	return row?.apiKey ?? null;
}

/** Saves a key only once TMDB has taken it; otherwise the old one stays. */
export async function saveApiKey(db: Db, typed: string): Promise<void> {
	const apiKey = typed.trim();
	// Both kinds of key are letters, digits, dots, dashes and underscores.
	if (!/^[\w.-]{16,2000}$/.test(apiKey)) {
		throw new InputError('That doesn’t look like a TMDB key. Copy it whole.');
	}
	try {
		await createTmdb({ key: apiKey }).check();
	} catch (error) {
		if (!(error instanceof TmdbError)) throw error;
		throw new InputError(
			error.problem === 'refused'
				? 'TMDB refused that key, so it was not saved.'
				: 'TMDB couldn’t be reached, so the key was not saved. Try again.'
		);
	}
	const values = { apiKey, status: 'ok' as const, checkedAt: new Date(), updatedAt: new Date() };
	await db
		.insert(connections)
		.values({ provider: TMDB, ...values })
		.onConflictDoUpdate({ target: connections.provider, set: values });
}

/** What an answer from TMDB says about the connection; some failures say nothing. */
const STATUS_AFTER: Partial<Record<TmdbProblem, ConnectionStatus>> = {
	refused: 'refused',
	unavailable: 'unreachable'
};

/**
 * Runs `use` with a client for the saved key, and notes on the connection how it went.
 * Null when there is no key.
 */
export async function withTmdb<T>(
	db: Db,
	use: (tmdb: Tmdb) => Promise<T>,
	{ signal }: { signal?: AbortSignal } = {}
): Promise<T | null> {
	const key = await getApiKey(db);
	if (!key) return null;
	// Only while the key is still the one that was used.
	const note = (status: ConnectionStatus) =>
		db
			.update(connections)
			.set({ status, checkedAt: new Date() })
			.where(and(isTmdb, eq(connections.apiKey, key), ne(connections.status, status)));
	try {
		const result = await use(createTmdb({ key, signal }));
		await note('ok');
		return result;
	} catch (error) {
		const status = error instanceof TmdbError ? STATUS_AFTER[error.problem] : undefined;
		// Giving up because the app is stopping says nothing about TMDB.
		if (status && !signal?.aborted) await note(status);
		throw error;
	}
}

export async function removeApiKey(db: Db): Promise<void> {
	await db.delete(connections).where(isTmdb);
}

const OPEN_LIBRARY = 'openlibrary';
const isOpenLibrary = eq(connections.provider, OPEN_LIBRARY);

/** The email sent with requests to Open Library, if an admin gave one. */
export async function getContact(db: Db): Promise<string | null> {
	const [row] = await db
		.select({ contact: connections.contact })
		.from(connections)
		.where(isOpenLibrary);
	return row?.contact ?? null;
}

/** Blank takes it away. */
export async function saveContact(db: Db, typed: string): Promise<void> {
	const contact = typed.trim();
	if (!contact) {
		await db.delete(connections).where(isOpenLibrary);
		return;
	}
	// It goes into a request header, so plain characters only.
	if (contact.length > 100 || !/^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(contact)) {
		throw new InputError('That doesn’t look like an email address.');
	}
	const values = { contact, status: 'ok' as const, updatedAt: new Date() };
	await db
		.insert(connections)
		.values({ provider: OPEN_LIBRARY, ...values })
		.onConflictDoUpdate({ target: connections.provider, set: values });
}
