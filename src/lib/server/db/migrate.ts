import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

// Any fixed number works; every instance of the app must use the same one.
const MIGRATION_LOCK = 4_815_162_342;

export async function runMigrations(url: string): Promise<void> {
	// One connection, so the session lock covers the migration itself.
	const client = postgres(url, { max: 1, connect_timeout: 5, onnotice: () => {} });
	try {
		await client`select pg_advisory_lock(${MIGRATION_LOCK})`;
		await migrate(drizzle(client), { migrationsFolder: resolve('drizzle') });
	} finally {
		// Closing the connection releases the lock.
		await client.end({ timeout: 5 });
	}
}
