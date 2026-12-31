/** A topic with a source keeps its extra fields out of the way until something is added by hand. */
import { eq } from 'drizzle-orm';
import type { Db } from '#lib/server/db/index.ts';
import { connections, items } from '#lib/server/db/schema.ts';
import { useTmdb } from '#lib/server/topics.ts';
import { FAKE_KEY } from '../tests/support/tmdb';
import { expect, expectPhoneFriendly, shot, signInAs, test } from './support/app';
import { question } from './support/flow';
import { topicBySlug } from './support/seed';

async function enableTmdb(db: Db) {
	await db.insert(connections).values({ provider: 'tmdb', apiKey: FAKE_KEY, status: 'ok' });
	await useTmdb(db, (await topicBySlug(db, 'movies')).id);
}

test('the extra fields wait until something is added by hand', async ({ page, app, user }) => {
	expect(user).toBeTruthy();
	await enableTmdb(app.db);
	await page.goto('/t/movies/add');
	const year = page.getByLabel('Release year');
	const director = page.getByLabel('Director');
	await expect(page.getByRole('button', { name: 'Add details by hand' })).toBeVisible();
	await expect(year).toBeHidden();
	await expect(director).toBeHidden();
	await expectPhoneFriendly(page);
	await shot(page, '43-add-short');

	await page.getByLabel('Name').pressSequentially('sand');
	await expect(page.getByRole('heading', { name: 'From TMDB' })).toBeVisible();
	await expect(year).toBeHidden();
	await page.getByRole('button', { name: 'Add “sand” by hand' }).click();
	await expect(year).toBeFocused();
	await expect(director).toBeVisible();

	// They stay while the name is changed.
	await page.getByLabel('Name').fill('Sandstorm Diary');
	await expect(year).toBeVisible();
	await year.fill('2001');
	await page.getByRole('button', { name: 'Rank it' }).click();
	await expect(question(page, 'How was it?')).toBeVisible();
	expect(await app.db.select().from(items)).toMatchObject([{ fields: { year: 2001 } }]);
});

test('the fields can be asked for before a name is typed', async ({ page, app, user }) => {
	expect(user).toBeTruthy();
	await enableTmdb(app.db);
	await page.goto('/t/movies/add');

	await page.getByRole('button', { name: 'Add details by hand' }).click();

	await expect(page.getByLabel('Release year')).toBeFocused();
	await expect(page.getByRole('button', { name: 'Add details by hand' })).toHaveCount(0);
});

test('Enter shows the fields when films are on offer', async ({ page, app, user }) => {
	expect(user).toBeTruthy();
	await enableTmdb(app.db);
	await page.goto('/t/movies/add');
	const name = page.getByLabel('Name');
	await name.pressSequentially('sand');
	await expect(page.getByRole('heading', { name: 'From TMDB' })).toBeVisible();

	await name.press('Enter');

	await expect(page.getByLabel('Release year')).toBeFocused();
	await expect(page).toHaveURL(/\/add$/);
	expect(await app.db.select().from(items)).toHaveLength(0);
});

test('what was typed by hand stays in view after a refusal', async ({ page, app, user }) => {
	expect(user).toBeTruthy();
	await enableTmdb(app.db);
	await page.goto('/t/movies/add');
	await page.getByRole('button', { name: 'Add details by hand' }).click();
	await page.getByLabel('Name').fill('Odd One');
	await page.getByLabel('Release year').fill('long ago');
	await page.getByRole('button', { name: 'Rank it' }).click();

	await expect(page.getByRole('alert')).toContainText('Release year has to be a number');
	await expect(page.getByLabel('Release year')).toHaveValue('long ago');
	await expect(page.getByLabel('Release year')).toBeVisible();
});

test('with JavaScript off the fields always show', async ({ browser, app, user }) => {
	await enableTmdb(app.db);
	const context = await browser.newContext({ javaScriptEnabled: false, baseURL: app.url });
	await signInAs(context, app, user);
	const page = await context.newPage();
	await page.goto('/t/movies/add');

	await expect(page.getByLabel('Release year')).toBeVisible();
	await expect(page.getByLabel('Director')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Add details by hand' })).toBeHidden();
	await page.getByLabel('Name').fill('Plain Film');
	await page.getByLabel('Release year').fill('1999');
	await page.getByRole('button', { name: 'Want to watch' }).click();

	await expect(page).toHaveURL(/tab=want/);
	const [item] = await app.db.select().from(items).where(eq(items.name, 'Plain Film'));
	expect(item!.fields).toEqual({ year: 1999 });
	await context.close();
});

test('a topic without a source shows its fields at once', async ({ page, app, user }) => {
	expect(user).toBeTruthy();
	await enableTmdb(app.db);
	await page.goto('/t/restaurants/add');

	await expect(page.getByLabel('City')).toBeVisible();
	await expect(page.getByLabel('Cuisine')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Add details by hand' })).toHaveCount(0);
});
