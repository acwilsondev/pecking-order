import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { closeDb, getDb } from '#lib/server/db/app.ts';
import { init } from '../../src/hooks.server';
import { testDb } from '../support/pg';

afterAll(() => closeDb());

describe('shutting down', () => {
	// The server emits this once it has stopped listening. Open database connections would
	// keep the process alive until it was killed.
	it('closes the database so the process can exit', async () => {
		const database = await testDb();
		await database.close();
		process.env.DATABASE_URL = database.url;
		await init();
		const db = getDb();
		await db.execute(sql`select 1`);

		(process.emit as (event: string, reason: string) => boolean)('sveltekit:shutdown', 'SIGTERM');

		await expect
			.poll(() =>
				db.execute(sql`select 1`).then(
					() => 'open',
					() => 'closed'
				)
			)
			.toBe('closed');
	});
});
