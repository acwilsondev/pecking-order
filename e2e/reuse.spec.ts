/**
 * One item page can turn into another without being made again. What was typed for the first must
 * not stay in the fields of the second, where the next save would store it.
 */
import { eq } from 'drizzle-orm';
import type { Page } from '@playwright/test';
import { items, rankings, type Item, type User } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/index.ts';
import { updateRankingDetails } from '#lib/server/rankings.ts';
import { expect, test } from './support/app';
import { seedItem, seedRank } from './support/seed';

async function ranked(db: Db, user: User, name: string, city: string): Promise<Item> {
	const item = await seedItem(db, user, name, { city });
	await seedRank(db, user, item);
	await updateRankingDetails(db, user.id, item.id, {
		note: `note of ${name}`,
		doneOn: '2025-01-01'
	});
	return item;
}

async function openDetails(page: Page) {
	const name = page.getByLabel('Name');
	if (!(await name.isVisible())) await page.getByText('Edit details').click();
}

const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true });

for (const [route, back] of [
	[
		'going back twice before the list has loaded',
		async (page: Page) => {
			await page.goBack({ waitUntil: 'commit' });
			await page.goBack({ waitUntil: 'commit' });
		}
	],
	['jumping back two pages', (page: Page) => page.evaluate(() => history.go(-2))]
] as const) {
	test(`one item’s text never reaches another, ${route}`, async ({ page, app, user }) => {
		const alpha = await ranked(app.db, user, 'Alpha', 'Springfield');
		await ranked(app.db, user, 'Beta', 'Shelbyville');

		await page.goto('/t/restaurants');
		await page.getByRole('link', { name: /Alpha/ }).click();
		await expect(heading(page, 'Alpha')).toBeVisible();
		await page.getByRole('link', { name: '← Restaurants' }).click();
		await page.getByRole('link', { name: /Beta/ }).click();
		await expect(heading(page, 'Beta')).toBeVisible();
		await page.getByLabel('Note').fill('new words on Beta');
		await page.getByLabel('Date').fill('2026-02-02');
		await page.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(page.getByRole('status')).toHaveText('Saved.');
		await openDetails(page);
		await page.getByLabel('Name').fill('Beta renamed');
		await page.getByLabel('City').fill('Ogdenville');
		await page.getByLabel('Cuisine').fill('Soup');

		// Slow enough that the list never arrives between the two steps.
		await page.route('**/__data.json*', async (request) => {
			await new Promise((done) => setTimeout(done, 600));
			await request.continue();
		});
		await back(page);

		await expect(heading(page, 'Alpha')).toBeVisible();
		await openDetails(page);
		await expect(page.getByLabel('Note')).toHaveValue('note of Alpha');
		await expect(page.getByLabel('Date')).toHaveValue('2025-01-01');
		await expect(page.getByLabel('Name')).toHaveValue('Alpha');
		await expect(page.getByLabel('City')).toHaveValue('Springfield');
		await expect(page.getByLabel('Cuisine')).toHaveValue('');

		// And saving stores Alpha's own.
		await page.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(page.getByRole('status')).toHaveText('Saved.');
		await page.getByRole('button', { name: 'Save details' }).click();
		await expect(page.getByRole('status')).toHaveText('Saved.');
		const [ranking] = await app.db.select().from(rankings).where(eq(rankings.itemId, alpha.id));
		expect(ranking).toMatchObject({ note: 'note of Alpha', doneOn: '2025-01-01' });
		const [item] = await app.db.select().from(items).where(eq(items.id, alpha.id));
		expect([item!.name, item!.fields]).toEqual(['Alpha', { city: 'Springfield' }]);
	});
}
