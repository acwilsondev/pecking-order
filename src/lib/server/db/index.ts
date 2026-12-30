import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema.ts';

export type Db = PostgresJsDatabase<typeof schema>;

export function createDb(url: string): { db: Db; close(): Promise<void> } {
	const client = postgres(url, { max: 10, connect_timeout: 5, onnotice: () => {} });
	return { db: drizzle(client, { schema }), close: () => client.end({ timeout: 5 }) };
}
