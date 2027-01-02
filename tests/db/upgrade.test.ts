import { eq } from 'drizzle-orm';
import postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { createDb } from '#lib/server/db/index.ts';
import { runMigrations } from '#lib/server/db/migrate.ts';
import { topics, users } from '#lib/server/db/schema.ts';
import { rankedList } from '#lib/server/rankings.ts';
import { suggestItems } from '#lib/server/suggest.ts';
import { wantList } from '#lib/server/wants.ts';
import { migrateFirst, migrateFirstRelease } from '../support/migrate-main';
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
		users: await sql`select id, username, display_name, password_hash, oidc_subject, is_admin,
			disabled, created_at from users order by username`,
		topics: await sql`select id, slug, name, icon, done_label, want_label, fields, archived,
			created_at from topics order by slug`,
		items: await sql`select id, topic_id, name, name_key, fields, created_by, created_at
			from items order by name`,
		rankings: await sql`select id, user_id, topic_id, item_id, bucket, position, note, done_on,
			created_at, updated_at from rankings`,
		wants: await sql`select * from wants`
	};
}

describe('upgrading a database that already has linked films', () => {
	it('adds the column for typed values and changes nothing', async () => {
		const url = await emptyDatabase();
		// The schema before that column: the first five migrations.
		await migrateFirst(url, 5);
		const sql = postgres(url, { max: 1, onnotice: () => {} });
		try {
			await fill(sql);
			await sql`update items set source = 'tmdb', source_id = '101', refreshed_at = now(),
				source_fields = ${['year']} where name = 'Dune'`;
			const rows = () => sql`select id, fields, source, source_id, source_fields, refreshed_at
				from items order by name`;
			const before = await rows();

			await runMigrations(url);

			expect(await rows()).toEqual(before);
			expect(await sql`select 1 from items where typed_fields is not null`).toHaveLength(0);
		} finally {
			await sql.end();
		}
	});
});

describe('upgrading a database from the first release', () => {
	it('keeps people, items, rankings, notes and wants as they were', async () => {
		const url = await emptyDatabase();
		await migrateFirstRelease(url);
		const sql = postgres(url, { max: 1, onnotice: () => {} });
		try {
			await fill(sql);
			const before = await snapshot(sql);

			await runMigrations(url);

			const films = before.topics.find((t) => t.slug === 'movies')!;
			films.fields = [{ key: 'year', label: 'Release year', type: 'number' }];
			expect(await snapshot(sql)).toEqual(before);
			// Nothing is linked or set up until somebody does it.
			const [added] = await sql`select count(*)::int as linked from items
				where source is not null or source_id is not null or poster_path is not null
					or original_title is not null or refreshed_at is not null or source_fields is not null
					or typed_fields is not null`;
			expect(added?.linked).toBe(0);
			expect(await sql`select 1 from topics where source is not null`).toHaveLength(0);
			expect(await sql`select 1 from connections`).toHaveLength(0);

			// And the app reads it: the list, its note, the wants and the suggestions.
			const { db, close } = createDb(url);
			const [alex] = await db.select().from(users);
			const [movies] = await db.select().from(topics).where(eq(topics.slug, 'movies'));
			expect(await rankedList(db, alex!.id, movies!.id)).toMatchObject([
				{ rank: 1, note: 'Sand everywhere.', doneOn: '2026-03-14', item: { name: 'Dune' } }
			]);
			expect(await wantList(db, alex!.id, movies!.id)).toMatchObject([{ name: 'Café Society' }]);
			expect(await suggestItems(db, alex!.id, movies!.id, 'cafe soc')).toMatchObject([
				{ name: 'Café Society', mine: { kind: 'want' } }
			]);
			await close();
			expect(await sql`select 1 from pg_extension where extname = 'pg_trgm'`).toHaveLength(1);
			// The planner never chose a trigram index over the topic's own, so there is none.
			expect(await sql`select 1 from pg_indexes where indexdef like '%gin_trgm_ops%'`).toEqual([]);
		} finally {
			await sql.end();
		}
	});
});

describe('upgrading a database that has rankings without a ranking date', () => {
	const day = (n: number) => new Date(Date.UTC(2025, 0, n));

	/** The schema before the column, the first six migrations, with some rows in it. */
	async function earlier(): Promise<{ url: string; sql: postgres.Sql }> {
		const url = await emptyDatabase();
		await migrateFirst(url, 6);
		const sql = postgres(url, { max: 1, onnotice: () => {} });
		await fill(sql);
		return { url, sql };
	}

	it('takes it from the newest matchup that placed the item, else from the first time', async () => {
		const { url, sql } = await earlier();
		try {
			const [alex] = await sql`select id from users`;
			const [movies] = await sql`select id from topics where slug = 'movies'`;
			const ids: Record<string, string> = {};
			for (const [i, name] of ['Placed', 'Removed and added'].entries()) {
				const [item] = await sql`insert into items (topic_id, name, name_key, created_by)
					values (${movies!.id}, ${name}, ${name}, ${alex!.id}) returning id`;
				ids[name] = item!.id;
				await sql`insert into rankings (user_id, topic_id, item_id, bucket, position, created_at)
					values (${alex!.id}, ${movies!.id}, ${item!.id}, 'liked', ${i + 1}, ${day(10)})`;
			}
			const [first] = await sql`select id from items where name = 'Dune'`;
			await sql`update rankings set created_at = ${day(1)} where item_id = ${first!.id}`;
			const matchup = (item: string, opponent: string, at: Date) =>
				sql`insert into matchups (user_id, item_id, opponent_id, result, created_at)
					values (${alex!.id}, ${item}, ${opponent}, 'new', ${at})`;
			await matchup(ids.Placed!, first!.id, day(20));
			await matchup(ids.Placed!, first!.id, day(30));
			// From before it was removed and added again. Being the opponent is not being placed.
			await matchup(ids['Removed and added']!, ids.Placed!, day(5));
			const rows = () => sql`select id, position, note, done_on, created_at, updated_at
				from rankings order by position`;
			const kept = await rows();

			await runMigrations(url);

			expect(await rows()).toEqual(kept);
			const dated = await sql`select i.name, r.ranked_at from rankings r
				join items i on i.id = r.item_id order by r.position`;
			expect(dated.map((r) => [r.name, r.ranked_at])).toEqual([
				['Dune', day(1)],
				['Placed', day(30)],
				['Removed and added', day(10)]
			]);
		} finally {
			await sql.end();
		}
	});

	it('lets the previous image keep saving rankings', async () => {
		const { url, sql } = await earlier();
		try {
			await runMigrations(url);
			const [ids] = await sql`select user_id, topic_id from rankings`;
			const [item] = await sql`select id from items where name = 'Café Society'`;

			// As the previous image writes a ranking: it knows nothing of the column.
			const [saved] = await sql`insert into rankings
				(user_id, topic_id, item_id, bucket, position, note, done_on)
				values (${ids!.user_id}, ${ids!.topic_id}, ${item!.id}, 'liked', 1, '', null)
				returning ranked_at`;

			expect(Math.abs(Date.now() - saved!.ranked_at.getTime())).toBeLessThan(60_000);
		} finally {
			await sql.end();
		}
	});
});

describe('upgrading a database from before the arena', () => {
	it('keeps rankings, notes, dates and matchups, and lets the previous image keep saving', async () => {
		const url = await emptyDatabase();
		// The first seven migrations: the schema of the previous image.
		await migrateFirst(url, 7);
		const sql = postgres(url, { max: 1, onnotice: () => {} });
		try {
			await fill(sql);
			const [ids] = await sql`select user_id, topic_id, item_id from rankings`;
			const [other] = await sql`select id from items where name = 'Café Society'`;
			await sql`update rankings set ranked_at = '2026-05-01T10:00:00.123456Z'`;
			await sql`insert into matchups (user_id, item_id, opponent_id, result)
				values (${ids!.user_id}, ${ids!.item_id}, ${other!.id}, 'new')`;
			const rankings = () => sql`select *, ranked_at::text as ranked from rankings`;
			const matchups = () => sql`select id, user_id, item_id, opponent_id, result, created_at
				from matchups`;
			const before = [await rankings(), await matchups()];

			await runMigrations(url);

			expect([await rankings(), await matchups()]).toEqual(before);
			expect(await sql`select 1 from matchups where arena is not null`).toHaveLength(0);

			// As the previous image writes them: it knows nothing of the new column.
			await sql`insert into rankings (user_id, topic_id, item_id, bucket, position, note)
				values (${ids!.user_id}, ${ids!.topic_id}, ${other!.id}, 'liked', 1, '')`;
			await sql`insert into matchups (user_id, item_id, opponent_id, result)
				values (${ids!.user_id}, ${other!.id}, ${ids!.item_id}, 'existing')`;
			expect(await matchups()).toHaveLength(2);
		} finally {
			await sql.end();
		}
	});
});

describe('upgrading the label of the films’ year', () => {
	type Field = { key: string; label: string; type: string };
	const year = (label = 'Year', key = 'year'): Field => ({ key, label, type: 'number' });
	const director: Field = { key: 'director', label: 'Director', type: 'text' };

	/** The schema of the previous image, with these topics besides the starter ones. */
	async function upgraded(
		added: { slug: string; source: string | null; fields: Field[] }[],
		moviesFields?: Field[]
	) {
		const url = await emptyDatabase();
		await migrateFirst(url, 7);
		const sql = postgres(url, { max: 1, onnotice: () => {} });
		await fill(sql);
		for (const { slug, source, fields } of added) {
			await sql`insert into topics (slug, name, icon, done_label, want_label, fields, source)
				values (${slug}, ${slug}, '*', 'Done', 'Want', ${sql.json(fields)}, ${source})`;
		}
		if (moviesFields) {
			await sql`update topics set fields = ${sql.json(moviesFields)} where slug = 'movies'`;
		}
		const values = () => sql`select id, fields, source_fields, typed_fields from items order by id`;
		const before = await values();

		await runMigrations(url);

		expect(await values()).toEqual(before);
		const rows = await sql`select slug, fields from topics`;
		await sql.end();
		return Object.fromEntries(rows.map((row) => [row.slug, row.fields]));
	}

	it('renames it for movies and topics with TMDB, keeping keys, order and values', async () => {
		const studio: Field = { key: 'studio', label: 'Studio', type: 'text' };

		const fields = await upgraded(
			[{ slug: 'shorts', source: 'tmdb', fields: [studio, year(), director] }],
			[year(), director]
		);

		expect(fields.movies).toEqual([year('Release year'), director]);
		expect(fields.shorts).toEqual([studio, year('Release year'), director]);
	});

	it('leaves every other field as it was', async () => {
		const added = [
			// Neither movies nor TMDB: a year of something else.
			{ slug: 'wine', source: null, fields: [year()] },
			{ slug: 'chosen', source: 'tmdb', fields: [year('Premiered'), director] },
			{ slug: 'other-key', source: 'tmdb', fields: [year('Year', 'year-2')] },
			// Renaming would give it two fields of one name, and its form could not be saved.
			{
				slug: 'taken',
				source: 'tmdb',
				fields: [year(), { key: 'release-year', label: 'Release Year', type: 'number' }]
			}
		];

		const fields = await upgraded(added, [year('year')]);

		for (const topic of added) expect(fields[topic.slug]).toEqual(topic.fields);
		expect(fields.movies).toEqual([year('year')]);
		expect(fields.restaurants).toHaveLength(2);
	});
});

describe('upgrading a database from before the rating setting', () => {
	it('keeps rankings, notes, dates and matchups, and lets the previous image keep saving', async () => {
		const url = await emptyDatabase();
		// The first nine migrations: the schema of the previous image.
		await migrateFirst(url, 9);
		const sql = postgres(url, { max: 1, onnotice: () => {} });
		try {
			await fill(sql);
			const [ids] = await sql`select user_id, topic_id, item_id from rankings`;
			const [other] = await sql`select id from items where name = 'Café Society'`;
			await sql`insert into matchups (user_id, item_id, opponent_id, result)
				values (${ids!.user_id}, ${ids!.item_id}, ${other!.id}, 'new')`;
			const rows = async () => ({
				rankings: await sql`select *, ranked_at::text as ranked from rankings`,
				matchups: await sql`select * from matchups`,
				wants: await sql`select * from wants`,
				users: await sql`select id, username, display_name, password_hash, is_admin from users`
			});
			const before = await rows();

			await runMigrations(url);

			expect(await rows()).toEqual(before);
			expect(await sql`select rating_display from users`).toEqual([{ rating_display: 'score' }]);

			// As the previous image writes them: it knows nothing of the new column.
			await sql`insert into users (username, display_name) values ('sam', 'Sam')`;
			await sql`insert into rankings (user_id, topic_id, item_id, bucket, position, note)
				values (${ids!.user_id}, ${ids!.topic_id}, ${other!.id}, 'liked', 1, '')`;
			expect(await sql`select 1 from rankings`).toHaveLength(2);
		} finally {
			await sql.end();
		}
	});
});

describe('upgrading a database that has a TMDB key', () => {
	it('keeps the key and adds an empty contact', async () => {
		const url = await emptyDatabase();
		// The schema before books: ten migrations.
		await migrateFirst(url, 10);
		const sql = postgres(url, { max: 1, onnotice: () => {} });
		try {
			await sql`insert into connections (provider, api_key, status) values ('tmdb', 'key', 'ok')`;

			await runMigrations(url);

			expect(await sql`select provider, api_key, status, contact from connections`).toEqual([
				{ provider: 'tmdb', api_key: 'key', status: 'ok', contact: null }
			]);
		} finally {
			await sql.end();
		}
	});
});
