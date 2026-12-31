/** Brings an empty database to the schema of the first release: its two migrations only. */
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

export const migrateFirstRelease = (url: string) => migrateFirst(url, 2);

/** Brings a database to the schema as it was after this many migrations. */
export async function migrateFirst(url: string, count: number): Promise<void> {
	const folder = await mkdtemp(join(tmpdir(), 'pecking-order-migrations-'));
	const client = postgres(url, { max: 1, onnotice: () => {} });
	try {
		await cp('drizzle', folder, { recursive: true });
		const file = join(folder, 'meta', '_journal.json');
		const journal = JSON.parse(await readFile(file, 'utf8'));
		journal.entries = journal.entries.slice(0, count);
		await writeFile(file, JSON.stringify(journal));
		await migrate(drizzle(client), { migrationsFolder: folder });
	} finally {
		await client.end();
		await rm(folder, { recursive: true, force: true });
	}
}
