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

/**
 * A server may lack pg_trgm or not allow it. One line saying so, or null for any other failure.
 * Migrations run in one transaction, so a failed one has changed nothing.
 */
export function missingExtension(error: unknown): string | null {
	const { query, cause } = error as { query?: unknown; cause?: { code?: string } };
	if (typeof query !== 'string' || !query.includes('CREATE EXTENSION')) return null;
	return `Can't start: Postgres would not create the pg_trgm extension, which this version needs (error ${cause?.code ?? 'unknown'}). Your data is unchanged. Allow pg_trgm on the database server, or go back to the previous image.`;
}
