import postgres from 'postgres';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { closeDb } from '#lib/server/db/app.ts';
import { init } from '../../src/hooks.server';
import { migrateFirstRelease } from '../support/migrate-main';
import { emptyDatabase } from '../support/pg';

afterAll(async () => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	await closeDb();
});

/** A server that won't create extensions, as some managed ones won't. */
async function blockExtensions(sql: postgres.Sql) {
	await sql.unsafe(`
		create function no_extensions() returns event_trigger language plpgsql as
			$$ begin raise exception 'extensions are not allowed here' using errcode = '42501'; end $$;
		create event trigger no_extensions on ddl_command_start
			when tag in ('CREATE EXTENSION') execute function no_extensions();
	`);
}

describe('starting where pg_trgm can’t be created', () => {
	it('says what to do in one line, changes nothing and exits non-zero', async () => {
		const url = await emptyDatabase();
		await migrateFirstRelease(url);
		const sql = postgres(url, { max: 1, onnotice: () => {} });
		try {
			await blockExtensions(sql);
			vi.stubEnv('DATABASE_URL', url);
			const lines = vi.spyOn(console, 'error').mockImplementation(() => {});
			const exit = vi.spyOn(process, 'exit').mockImplementation((code) => {
				throw new Error(`exit ${code}`);
			});

			await expect(init()).rejects.toThrow('exit 1');

			expect(exit).toHaveBeenCalledWith(1);
			expect(lines.mock.calls).toHaveLength(1);
			const line = String(lines.mock.calls[0]![0]);
			expect(line).not.toContain('\n');
			for (const part of ['pg_trgm', 'unchanged', 'Allow', 'previous image', '42501']) {
				expect(line).toContain(part);
			}
			const [state] = await sql`select
				(select count(*)::int from drizzle.__drizzle_migrations) as migrations,
				to_regclass('public.connections') as connections`;
			expect(state).toEqual({ migrations: 2, connections: null });
		} finally {
			await sql.end();
		}
	});
});
