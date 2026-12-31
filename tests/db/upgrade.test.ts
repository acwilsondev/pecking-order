import postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { runMigrations } from '#lib/server/db/migrate.ts';
import { migrateFirstRelease } from '../support/migrate-main';
import { emptyDatabase } from '../support/pg';

/** People, items, rankings, notes and wants, written the way the first release stored them. */
async function fill(sql: postgres.Sql) {
	const [alex] = await sql`insert into users (username, display_name, is_admin)
		values ('alex', 'Alex', true) returning id`;
	const [movies] = await sql`select id from topics where slug = 'movies'`;
	const [ranked] = await sql`insert into items (topic_id, name, name_key, fields, created_by)
		values (${movies!.id}, 'Dune', 'dune', ${sql.json({ year: 2021 })}, ${alex!.id}) returning id`;
	const [wanted] = await sql`insert into items (topic_id, name, name_key, created_by)
		values (${movies!.id}, 'Café Society', 'café society', ${alex!.id}) returning id`;
	await sql`insert into rankings (user_id, topic_id, item_id, bucket, position, note, done_on)
		values (${alex!.id}, ${movies!.id}, ${ranked!.id}, 'liked', 0, 'Sand everywhere.', '2026-03-14')`;
	await sql`insert into wants (user_id, item_id) values (${alex!.id}, ${wanted!.id})`;
}

/** Every row, with only the columns the first release had. */
async function snapshot(sql: postgres.Sql) {
	return {
		users: await sql`select * from users order by username`,
		topics: await sql`select id, slug, name, icon, done_label, want_label, fields, archived,
			created_at from topics order by slug`,
		items: await sql`select id, topic_id, name, name_key, fields, created_by, created_at
			from items order by name`,
		rankings: await sql`select * from rankings`,
		wants: await sql`select * from wants`
	};
}

describe('upgrading a database from the first release', () => {
	it('keeps people, items, rankings, notes and wants as they were', async () => {
		const url = await emptyDatabase();
		await migrateFirstRelease(url);
		const sql = postgres(url, { max: 1, onnotice: () => {} });
		try {
			await fill(sql);
			const before = await snapshot(sql);

			await runMigrations(url);

			expect(await snapshot(sql)).toEqual(before);
			const [index] = await sql`select indexdef from pg_indexes
				where indexname = 'items_name_key_trgm'`;
			expect(index?.indexdef).toContain('gin_trgm_ops');
		} finally {
			await sql.end();
		}
	});
});
