import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { inject } from 'vitest';
import { createDb, type Db } from '#lib/server/db/index.ts';
import { runMigrations } from '#lib/server/db/migrate.ts';

/** An empty database on the shared test server. */
export async function emptyDatabase(): Promise<string> {
	const admin = inject('pgUrl');
	const name = `t_${randomUUID().replaceAll('-', '')}`;
	const sql = postgres(admin, { max: 1 });
	await sql.unsafe(`create database ${name}`);
	await sql.end();
	const url = new URL(admin);
	url.pathname = `/${name}`;
	return url.toString();
}

/** A fresh, migrated database per test file. */
export async function testDb(): Promise<{ db: Db; url: string; close(): Promise<void> }> {
	const url = await emptyDatabase();
	await runMigrations(url);
	const { db, close } = createDb(url);
	return { db, url, close };
}
