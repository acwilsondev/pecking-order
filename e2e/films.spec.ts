import { eq } from 'drizzle-orm';
import { connections, items, rankings, topics } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/index.ts';
import { saveTopic } from '#lib/server/topics.ts';
import { FAKE_KEY } from '../tests/support/tmdb';
import { expect, expectPhoneFriendly, shot, test } from './support/app';
import { person, seedItem, seedRank, topicBySlug } from './support/seed';
import { feel, matchup, question } from './support/flow';

async function enableTmdb(db: Db) {
	await db.insert(connections).values({ provider: 'tmdb', apiKey: FAKE_KEY, status: 'ok' });
	const movies = await topicBySlug(db, 'movies');
	await saveTopic(db, { ...movies, source: 'tmdb' }, movies.id);
}

/** Links through the app's service, pointed at this test's stand-in. */
async function linkItem(db: Db, itemId: string, tmdbId: number) {
	const films = await import('#lib/server/sourced.ts');
	return films.linkItem(db, itemId, tmdbId);
}

const posters = (scope: import('@playwright/test').Locator) => scope.getByTestId('poster');

test('add a film from TMDB, rank it, and see its poster', async ({ page, app, user }) => {
	await enableTmdb(app.db);
	const other = await person(app.db, 'robin', 'Robin');
	const old = await seedItem(app.db, user, 'Sandcastle', { year: '1999' }, 'movies');
	await seedRank(app.db, user, old);
	await seedRank(app.db, other, old);

	await page.goto('/t/movies/add');
	await page.getByLabel('Name').pressSequentially('sand');
	const suggestions = page.getByRole('region', { name: 'Suggestions' });
	await expect(suggestions.getByRole('heading', { name: 'From TMDB' })).toBeVisible();
	await expect(suggestions.getByRole('heading', { name: 'Already here' })).toBeVisible();
	await expect(page.getByRole('status')).toHaveText('4 suggestions.');
	const image = posters(suggestions).locator('img').nth(0);
	await expect(image).toHaveAttribute('referrerpolicy', 'no-referrer');
	await expect(image).toHaveAttribute('loading', 'lazy');
	await expect(image).toHaveAttribute('alt', '');
	await expect(image).toHaveAttribute('src', 'https://image.tmdb.org/t/p/w92/sand2021.jpg');
	await expectPhoneFriendly(page);
	await shot(page, '20-suggest-films');

	await suggestions.getByRole('button', { name: /Sand Planet 1984/ }).click();
	await expect(page.getByTestId('chosen')).toContainText('1984');
	await expect(page.getByLabel('Release year')).toHaveCount(0);
	await expectPhoneFriendly(page);
	await shot(page, '21-chosen-film');
	await page.getByRole('button', { name: 'Rank it' }).click();
	await feel(page, 'Liked it');
	await expect(matchup(page)).toBeVisible();
	await expect(posters(page.getByRole('main'))).toHaveCount(2);
	await expectPhoneFriendly(page);
	await shot(page, '22-matchup-posters');
	await page.getByTestId('new-item').click();
	await expect(page.getByTestId('placed')).toContainText('#1 of 2');
	await shot(page, '23-placed');

	const [film] = await app.db.select().from(items).where(eq(items.sourceId, '103'));
	expect(film).toMatchObject({ fields: { year: 1984, director: 'Bo Finch, Cy Wren' } });

	await page.getByRole('link', { name: 'Back to Movies' }).click();
	await expect(posters(page.getByTestId('ranked'))).toHaveCount(2);
	await expectPhoneFriendly(page);
	await shot(page, '24-list-posters');
	await page.goto(`/t/movies?tab=compare&with=${other.id}`);
	await expect(posters(page.getByTestId('shared'))).toHaveCount(1);
	await expectPhoneFriendly(page);
	await shot(page, '25-compare-posters');

	await page.goto(`/t/movies/item/${film!.id}`);
	await expect(posters(page.getByRole('main'))).toHaveCount(1);
	await page.getByText('Edit details').click();
	await expect(page.getByLabel('Release year')).toBeDisabled();
	await expect(page.getByLabel('Director')).toBeDisabled();
	await page.getByLabel('Name').fill('Sand Planet (old)');
	await page.getByRole('button', { name: 'Save details' }).click();
	await expect(page.getByRole('status')).toContainText('Saved');
	await expectPhoneFriendly(page);
	await shot(page, '26-item-linked');
	await page.getByText('Unlink from TMDB').click();
	await expectPhoneFriendly(page);
	await shot(page, '26b-unlink');
	await page.getByRole('button', { name: 'Yes, unlink it' }).click();
	await expect(page.getByRole('status')).toContainText('Unlinked');
	await expect(page.getByLabel('Release year')).toBeEnabled();
	// TMDB's year and director went with the film.
	await expect(page.getByLabel('Release year')).toHaveValue('');
	await expect(page.getByLabel('Director')).toHaveValue('');
});

test('add by hand while TMDB is down', async ({ page, app, user, tmdb }) => {
	expect(user).toBeTruthy();
	await enableTmdb(app.db);
	await seedItem(app.db, user, 'Sandcastle', {}, 'movies');
	tmdb.mode = 'down';

	await page.goto('/t/movies/add');
	await page.getByLabel('Name').pressSequentially('sand');
	const suggestions = page.getByRole('region', { name: 'Suggestions' });
	await expect(suggestions.getByRole('button', { name: /Sandcastle/ })).toBeVisible();
	await expect(suggestions.getByText('TMDB can’t be reached right now.')).toBeVisible();
	await expectPhoneFriendly(page);
	await shot(page, '27-tmdb-down');
	await page.getByRole('button', { name: 'Add “sand” by hand' }).click();
	await page.getByLabel('Name').fill('Sand Storm');
	await page.getByRole('button', { name: 'Add “Sand Storm” by hand' }).click();
	await page.getByRole('button', { name: 'Want to watch' }).click();

	await expect(page).toHaveURL(/tab=want/);
	await expect(posters(page.getByTestId('wanted'))).toHaveCount(1);
	await expectPhoneFriendly(page);
	await shot(page, '28-want-placeholder');
	expect(await app.db.select().from(items)).toHaveLength(2);
});

test('link a film you already added', async ({ page, app, user }) => {
	await enableTmdb(app.db);
	const item = await seedItem(app.db, user, 'Sand Planet', {}, 'movies');
	await seedRank(app.db, user, item);

	// Picking that film from the search asks about the one typed by hand.
	await page.goto('/t/movies/add');
	await page.getByLabel('Name').pressSequentially('sand pl');
	await page.getByRole('button', { name: /Sand Planet 2021/ }).click();
	await page.getByRole('button', { name: 'Want to watch' }).click();
	await expect(question(page, 'Is it this one?')).toBeVisible();
	await expectPhoneFriendly(page);
	await shot(page, '29-is-it-this-film');
	await page.getByRole('button', { name: '← Change the name' }).click();
	await expect(page.getByLabel('Name')).toHaveValue('sand pl');

	await page.goto(`/t/movies/item/${item.id}`);
	await page.getByText('Find on TMDB').click();
	await expect(page.getByLabel('Search TMDB')).toHaveValue('Sand Planet');
	await page.getByRole('button', { name: 'Search', exact: true }).click();
	await expect(page.getByTestId('found').getByRole('listitem')).toHaveCount(3);
	await expectPhoneFriendly(page);
	await shot(page, '30-find-on-tmdb');
	await page.getByRole('button', { name: /Sand Planet 2021/ }).click();

	await expect(page.getByRole('status')).toContainText('Linked');
	await expect(page.getByTestId('fields')).toContainText('2021 · Ada Lark');
	expect(await app.db.select().from(items)).toMatchObject([{ id: item.id, sourceId: '101' }]);
	expect(await app.db.select().from(rankings)).toHaveLength(1);
});

test('only what TMDB supplied is locked', async ({ page, app, user, tmdb }) => {
	process.env.TMDB_TEST_BASE_URL = tmdb.url;
	await enableTmdb(app.db);
	const item = await seedItem(app.db, user, 'Harbor', { director: 'Typed Person' }, 'movies');
	await linkItem(app.db, item.id, 101);
	await app.db
		.update(items)
		.set({ sourceFields: ['year'] })
		.where(eq(items.id, item.id));

	await page.goto(`/t/movies/item/${item.id}`);
	await page.getByText('Edit details').click();
	await expect(page.getByLabel('Release year')).toBeDisabled();
	await expect(page.getByLabel('Director')).toBeEnabled();
	await expect(page.getByText('Release year comes from TMDB.')).toBeVisible();
	await expectPhoneFriendly(page);
	await shot(page, '33-partly-locked');
	await page.getByLabel('Director').fill('Another Person');
	await page.getByRole('button', { name: 'Save details' }).click();
	await expect(page.getByRole('status')).toContainText('Saved');
});

test('a typed release year gives way on screen to the film’s, and comes back', async ({
	page,
	app,
	user,
	tmdb
}) => {
	process.env.TMDB_TEST_BASE_URL = tmdb.url;
	await enableTmdb(app.db);
	await seedItem(app.db, user, 'Sand Planet', {}, 'movies');
	const [item] = await app.db.select().from(items);
	await page.goto(`/t/movies/item/${item!.id}`);
	const year = page.getByLabel('Release year');
	await page.getByText('Edit details').click();
	await year.fill('1999');
	await page.getByRole('button', { name: 'Save details' }).click();
	await expect(page.getByRole('status')).toHaveText('Saved.');

	await page.getByText('Find on TMDB').click();
	await page.getByRole('button', { name: 'Search', exact: true }).click();
	await page.getByRole('button', { name: /Sand Planet 2021/ }).click();
	await expect(page.getByRole('status')).toContainText('Linked');
	await expect(year).toBeDisabled();
	await expect(year).toHaveValue('2021');

	await page.getByText('Unlink from TMDB').click();
	await page.getByRole('button', { name: 'Yes, unlink it' }).click();
	await expect(page.getByRole('status')).toContainText('Unlinked');
	await expect(year).toBeEnabled();
	await expect(year).toHaveValue('1999');
});

test('a topic without a source looks as it did', async ({ page, app, user }) => {
	await enableTmdb(app.db);
	await seedRank(app.db, user, await seedItem(app.db, user, 'Sandwich Bar'));
	await page.goto('/t/restaurants');
	await expect(page.getByTestId('ranked')).toBeVisible();
	await expect(page.getByTestId('poster')).toHaveCount(0);
	await page.goto('/t/restaurants/add');
	await page.getByLabel('Name').pressSequentially('sand');
	await expect(page.getByRole('button', { name: 'Add “sand” by hand' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'From TMDB' })).toHaveCount(0);
	await expect(page.getByTestId('poster')).toHaveCount(0);
	// Turned off again, a topic drops its posters.
	await app.db.update(topics).set({ source: null }).where(eq(topics.slug, 'movies'));
	await page.goto('/t/movies');
	await expect(page.getByTestId('poster')).toHaveCount(0);
});

test('the About page credits TMDB', async ({ page, user }) => {
	expect(user).toBeTruthy();
	await page.goto('/');
	await page.getByRole('link', { name: 'About' }).click();
	await expect(
		page.getByText(
			'This application uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.'
		)
	).toBeVisible();
	const logo = page.getByRole('img', { name: 'The Movie Database (TMDB)' });
	await expect(logo).toBeVisible();
	const height = async (locator: typeof logo) => (await locator.boundingBox())!.height;
	// Less prominent than the app's own name.
	expect(await height(logo)).toBeLessThan(await height(page.getByRole('heading', { level: 1 })));
	await expectPhoneFriendly(page);
	await shot(page, '31-about');
});
