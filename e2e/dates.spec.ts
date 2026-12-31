import { eq } from 'drizzle-orm';
import type { Locator, Page } from '@playwright/test';
import { rankings } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/index.ts';
import { expect, expectPhoneFriendly, shot, signInAs, test, type App } from './support/app';
import { answerAll, feel } from './support/flow';
import { person, seedItem, seedRank } from './support/seed';

const DAY_MS = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);

const dated = (db: Db, itemId: string, rankedAt: Date) =>
	db.update(rankings).set({ rankedAt }).where(eq(rankings.itemId, itemId));

/** Ranked best first: a middling age, the newest, then the oldest. */
async function threeRanked(app: App, user: Parameters<typeof seedRank>[1]) {
	const items = [];
	for (const [name, city, age] of [
		['Middle', 'Springfield', 95],
		['Newest', 'Shelbyville', 1],
		['Oldest', 'Springfield', 800]
	] as const) {
		const item = await seedItem(app.db, user, name, { city });
		await seedRank(app.db, user, item);
		await dated(app.db, item.id, daysAgo(age));
		items.push(item);
	}
	return items;
}

const rows = (page: Page) => page.getByTestId('ranked').getByRole('listitem');

/** Each entry's rank number and name, in the order shown. */
const order = async (list: Locator) =>
	Promise.all(
		(await list.all()).map(
			async (row) =>
				`${await row.locator('.position').innerText()} ${await row.getByTestId('name').innerText()}`
		)
	);

const BY_RANK = ['1 Middle', '2 Newest', '3 Oldest'];

test('the list shows when each was ranked, and sorts by it', async ({ page, app, user }) => {
	await threeRanked(app, user);
	await page.goto('/t/restaurants');

	await expect(rows(page).nth(0)).toContainText('Ranked 3 months ago');
	await expect(rows(page).nth(1)).toContainText('Ranked yesterday');
	await expect(rows(page).nth(2)).toContainText('Ranked 2 years ago');
	const sort = page.getByLabel('Sort');
	await expect(sort).toHaveValue('');
	expect(await order(rows(page))).toEqual(BY_RANK);

	await sort.selectOption({ label: 'Oldest first' });
	await expect(page).toHaveURL(/sort=oldest/);
	await expect.poll(() => order(rows(page))).toEqual(['3 Oldest', '1 Middle', '2 Newest']);
	await expectPhoneFriendly(page);
	await shot(page, '40-sorted');

	// Together with a filter, and both stay in the address.
	await page.getByLabel('City').selectOption('Springfield');
	await expect(page).toHaveURL(/sort=oldest.*f\.city=Springfield|f\.city=Springfield.*sort=oldest/);
	await expect.poll(() => order(rows(page))).toEqual(['3 Oldest', '1 Middle']);
	await page.reload();
	await expect(sort).toHaveValue('oldest');
	await expect(page.getByLabel('City')).toHaveValue('Springfield');
	expect(await order(rows(page))).toEqual(['3 Oldest', '1 Middle']);

	await sort.selectOption({ label: 'Newest first' });
	await expect.poll(() => order(rows(page))).toEqual(['1 Middle', '3 Oldest']);
	await sort.selectOption({ label: 'Rank' });
	await expect(page).not.toHaveURL(/sort=/);
	await expect.poll(() => order(rows(page))).toEqual(['1 Middle', '3 Oldest']);
});

test('ranking again moves it to the end of "Oldest first"', async ({ page, app, user }) => {
	const [, , oldest] = await threeRanked(app, user);
	await page.goto(`/t/restaurants/rank/${oldest!.id}`);
	await feel(page, 'Liked it');
	await answerAll(page, 'Oldest', ['Middle', 'Newest', 'Oldest']);

	await page.goto('/t/restaurants?sort=oldest');
	await expect.poll(() => order(rows(page))).toEqual(['1 Middle', '2 Newest', '3 Oldest']);
	await expect(rows(page).nth(2)).toContainText('Ranked today');
});

test('dates and the sort go by the person’s time zone', async ({ browser, app, user }) => {
	const [middle] = await threeRanked(app, user);
	await dated(app.db, middle!.id, new Date('2025-03-02T12:00:00Z'));
	// Fourteen hours ahead of UTC, so it was already the 3rd there.
	const context = await browser.newContext({
		baseURL: app.url,
		timezoneId: 'Pacific/Kiritimati',
		viewport: { width: 390, height: 844 }
	});
	await signInAs(context, app, user);
	const page = await context.newPage();
	const complaints: string[] = [];
	page.on('console', (message) => {
		if (['warning', 'error'].includes(message.type())) complaints.push(message.text());
	});

	await page.goto(`/t/restaurants/item/${middle!.id}`);

	await expect(page.getByText('Last ranked 3 March 2025')).toBeVisible();
	await expect(page.getByLabel('Date you did it')).toHaveValue('');
	await expectPhoneFriendly(page);
	await shot(page, '41-item-dated');
	// From now on the server knows, and its own page is right from the start.
	const served = await page.request.get(`/t/restaurants/item/${middle!.id}`);
	expect(await served.text()).toContain('3 March 2025');
	expect(complaints).toEqual([]);
	await context.close();
});

test('sorting and filtering work with JavaScript off', async ({ browser, app, user }) => {
	await threeRanked(app, user);
	const context = await browser.newContext({ javaScriptEnabled: false, baseURL: app.url });
	await signInAs(context, app, user);
	const page = await context.newPage();
	await page.goto('/t/restaurants');
	await expect(rows(page).nth(1)).toContainText('Ranked yesterday');

	await page.getByLabel('Sort').selectOption('newest');
	await page.getByLabel('City').selectOption('Springfield');
	await page.getByRole('button', { name: 'Apply' }).click();

	await expect(page).toHaveURL(/sort=newest/);
	expect(await order(rows(page))).toEqual(['1 Middle', '3 Oldest']);
	await context.close();
});

test('somebody else’s list under Compare is as it was', async ({ page, app, user }) => {
	expect(user).toBeTruthy();
	const other = await person(app.db, 'robin', 'Robin');
	await seedRank(app.db, other, await seedItem(app.db, other, 'Theirs'));

	await page.goto(`/t/restaurants?tab=compare&with=${other.id}&sort=oldest`);

	await expect(rows(page)).toHaveCount(1);
	await expect(page.locator('main')).not.toContainText('Ranked today');
	await expect(page.getByLabel('Sort')).toHaveCount(0);
});
