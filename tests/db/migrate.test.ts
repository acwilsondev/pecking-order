import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '#lib/server/db/index.ts';
import { runMigrations } from '#lib/server/db/migrate.ts';
import { topics } from '#lib/server/db/schema.ts';
import { emptyDatabase } from '../support/pg';

async function allTopics(url: string) {
	const { db, close } = createDb(url);
	const rows = await db.select().from(topics).orderBy(topics.slug);
	await close();
	return rows;
}

describe('migrations', () => {
	it('run twice and create the starter topics once', async () => {
		const url = await emptyDatabase();
		await runMigrations(url);
		await runMigrations(url);

		const rows = await allTopics(url);
		expect(rows.map((t) => t.slug)).toEqual(['movies', 'restaurants']);
		const [movies, restaurants] = rows;
		expect(restaurants).toMatchObject({
			name: 'Restaurants',
			doneLabel: 'Been',
			wantLabel: 'Want to try',
			archived: false,
			fields: [
				{ key: 'city', label: 'City', type: 'text' },
				{ key: 'cuisine', label: 'Cuisine', type: 'text' }
			]
		});
		expect(movies).toMatchObject({
			name: 'Movies',
			doneLabel: 'Watched',
			wantLabel: 'Want to watch',
			fields: [{ key: 'year', label: 'Release year', type: 'number' }]
		});
	});

	it('leave an archived starter topic archived', async () => {
		const url = await emptyDatabase();
		await runMigrations(url);
		const { db, close } = createDb(url);
		await db.update(topics).set({ archived: true }).where(eq(topics.slug, 'movies'));
		await close();

		await runMigrations(url);

		const rows = await allTopics(url);
		expect(rows).toHaveLength(2);
		expect(rows.find((t) => t.slug === 'movies')?.archived).toBe(true);
	});

	it('can run from two processes at once', async () => {
		const url = await emptyDatabase();
		await Promise.all([runMigrations(url), runMigrations(url)]);
		expect(await allTopics(url)).toHaveLength(2);
	});
});
