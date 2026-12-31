/**
 * The first visit from outside UTC corrects the dates on screen. Nothing being typed may be lost
 * to that, however slowly the page arrives.
 */
import { eq } from 'drizzle-orm';
import type { Page } from '@playwright/test';
import { rankings } from '#lib/server/db/schema.ts';
import { expect, signInAs, test } from './support/app';
import { seedItem, seedRank } from './support/seed';

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function typeEverywhere(page: Page) {
	await page.getByLabel('Note').fill('Half a sentence');
	await page.getByLabel('Date you did it').fill('2025-01-20');
	await page.getByText('Edit details').click();
	await page.getByLabel('Name').fill('Renaming it');
	await page.getByLabel('City').fill('Shelbyville');
}

async function expectKept(page: Page) {
	await expect(page.getByLabel('Note')).toHaveValue('Half a sentence');
	await expect(page.getByLabel('Date you did it')).toHaveValue('2025-01-20');
	await expect(page.getByLabel('Name')).toHaveValue('Renaming it');
	await expect(page.getByLabel('City')).toHaveValue('Shelbyville');
}

for (const [when, cookiesBlocked] of [
	['', false],
	[' with the time zone cookie blocked', true]
] as const) {
	test(`typing on an item page survives a slow first visit${when}`, async ({
		browser,
		app,
		user
	}) => {
		const item = await seedItem(app.db, user, 'Middle', { city: 'Springfield' });
		await seedRank(app.db, user, item);
		await app.db
			.update(rankings)
			.set({ rankedAt: new Date('2025-03-02T12:00:00Z') })
			.where(eq(rankings.itemId, item.id));
		// Fourteen hours ahead of UTC, so it was already the 3rd there.
		const context = await browser.newContext({
			baseURL: app.url,
			timezoneId: 'Pacific/Kiritimati',
			viewport: { width: 390, height: 844 }
		});
		await signInAs(context, app, user);
		if (cookiesBlocked) {
			await context.addInitScript(() =>
				Object.defineProperty(document, 'cookie', { get: () => '', set: () => {} })
			);
		}
		const page = await context.newPage();
		// The script arrives late, and so would anything it asked for again.
		for (const slow of ['**/*.js', '**/__data.json*']) {
			await page.route(slow, async (route) => {
				await pause(1500);
				await route.continue();
			});
		}

		// Typed before the script has run, and then while it would be asking again.
		await page.goto(`/t/restaurants/item/${item.id}`, { waitUntil: 'commit' });
		await typeEverywhere(page);
		await expect(page.getByText('Last ranked 3 March 2025')).toBeVisible();
		await expectKept(page);
		await page.waitForTimeout(2500);
		await expectKept(page);

		await page.reload({ waitUntil: 'commit' });
		await expect(page.getByText('Last ranked 3 March 2025')).toBeVisible();
		await page.getByLabel('Note').fill('Typed after');
		await page.waitForTimeout(2500);
		await expect(page.getByLabel('Note')).toHaveValue('Typed after');
		await context.close();
	});
}

test('the list says when in the person’s own zone, with cookies blocked too', async ({
	browser,
	app,
	user
}) => {
	const item = await seedItem(app.db, user, 'Middle');
	await seedRank(app.db, user, item);
	// A time that UTC and fourteen hours ahead count differently, whatever the hour is now.
	const early = new Date().getUTCHours() < 10;
	const then = new Date();
	then.setUTCHours(early ? -1 : 9, 59, 0, 0);
	await app.db.update(rankings).set({ rankedAt: then });
	const context = await browser.newContext({ baseURL: app.url, timezoneId: 'Pacific/Kiritimati' });
	await signInAs(context, app, user);
	await context.addInitScript(() =>
		Object.defineProperty(document, 'cookie', { get: () => '', set: () => {} })
	);
	const page = await context.newPage();

	await page.goto('/t/restaurants');

	await expect(page.getByTestId('ranked')).toContainText(
		early ? 'Ranked today' : 'Ranked yesterday'
	);
	await context.close();
});
