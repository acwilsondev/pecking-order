/** Keys for outside services, set under Admin. A key never goes back to a browser. */
import { eq } from 'drizzle-orm';
import type { Db } from './db/index.ts';
import { connections } from './db/schema.ts';
import { InputError } from './errors.ts';
import { createTmdb, TmdbError } from './tmdb.ts';

const TMDB = 'tmdb';

export type ConnectionStatus = 'ok' | 'refused' | 'unreachable';
export type Connection = { status: ConnectionStatus; lastFour: string; checkedAt: Date | null };

const isTmdb = eq(connections.provider, TMDB);

/** What may be shown about the connection: everything but the key. */
export async function getConnection(db: Db): Promise<Connection | null> {
	const [row] = await db.select().from(connections).where(isTmdb);
	return row
		? { status: row.status, lastFour: row.apiKey.slice(-4), checkedAt: row.checkedAt }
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

export async function removeApiKey(db: Db): Promise<void> {
	await db.delete(connections).where(isTmdb);
}
