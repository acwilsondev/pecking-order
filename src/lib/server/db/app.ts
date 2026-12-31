import { readConfig } from '../config.ts';
import { createDb, type Db } from './index.ts';

let connection: ReturnType<typeof createDb> | undefined;
let stopped = false;

/** The app's one connection pool, opened on first use. */
export function getDb(): Db {
	if (!connection) {
		// A pool opened while stopping would never be closed, and the process would not exit.
		if (stopped) throw new Error('The database is closed');
		connection = createDb(readConfig().databaseUrl);
	}
	return connection.db;
}

/** Closes the pool; the next use opens another. */
export async function closeDb(): Promise<void> {
	const current = connection;
	connection = undefined;
	await current?.close();
}

/** Closes the pool for good, as the app stops: what asks afterwards is refused. */
export async function stopDb(): Promise<void> {
	stopped = true;
	// Kept, so that the pool itself refuses whoever already holds it or asks again.
	await connection?.close();
}
