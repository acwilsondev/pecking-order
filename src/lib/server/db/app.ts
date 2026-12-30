import { readConfig } from '../config.ts';
import { createDb, type Db } from './index.ts';

let connection: ReturnType<typeof createDb> | undefined;

/** The app's one connection pool, opened on first use. */
export function getDb(): Db {
	connection ??= createDb(readConfig().databaseUrl);
	return connection.db;
}

export async function closeDb(): Promise<void> {
	const current = connection;
	connection = undefined;
	await current?.close();
}
