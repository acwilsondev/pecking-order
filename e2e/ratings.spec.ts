/** A rating shows as a score or a mood, as each person chooses, wherever it shows. */
import type { Locator, Page } from '@playwright/test';
import { users, type User } from '#lib/server/db/schema.ts';
import type { Bucket } from '#lib/ranking/engine.ts';
import { expect, expectPhoneFriendly, shot, test, type App } from './support/app';
import { answerAll, feel } from './support/flow';
import { person, seedItem, seedRank } from './support/seed';

const LIST: [string, Bucket][] = [
	['Thai Garden', 'liked'],
	['Slice House', 'liked'],
	['Corner Diner', 'fine'],
	['Soup Cart', 'fine'],
	['Grease Pit', 'disliked']
];

async function ranked(app: App, user: User, list = LIST) {
	const items = [];
	for (const [name, bucket] of list) {
		const item = await seedItem(app.db, user, name);
		await seedRank(app.db, user, item, bucket);
		items.push(item);
	}
	return items;
}

const rows = (page: Page) => page.getByTestId('ranked').getByRole('listitem');
/** What each rating on screen says, in order. */
const ratings = (within: Locator | Page) => within.getByTestId('rating').allInnerTexts();

/** The ratings of whoever's list it is: a card also shows your own, below. */
const theirs = (page: Page) =>
	page.getByTestId('ranked').locator('.entry').getByTestId('rating').allInnerTexts();

const SCORES = ['10.0', '6.7', '6.6', '3.4', '3.3'];
const MOODS = ['Positive', 'Positive', 'Neutral', 'Neutral', 'Negative'];

async function choose(page: Page, choice: 'Score' | 'Mood') {
	await page.goto('/account');
	await page.getByRole('radio', { name: choice }).check();
	await page.getByRole('button', { name: 'Save ratings' }).click();
	await expect(page.getByRole('status')).toHaveText('Saved.');
}

test('a list shows each rank on the left and one rating on the right, by the setting', async ({
	page,
	app,
	user
}) => {
	await ranked(app, user);
	await page.goto('/t/restaurants');

	await expect(rows(page).getByTestId('rating')).toHaveText(SCORES);
	await expect(rows(page).getByTestId('rank')).toHaveText(['1', '2', '3', '4', '5']);
	const [rank, name, rating] = await Promise.all(
		['rank', 'name', 'rating'].map((id) => rows(page).first().getByTestId(id).boundingBox())
	);
	expect(rank!.x).toBeLessThan(name!.x);
	expect(rating!.x).toBeGreaterThan(name!.x + name!.width);
	await expectPhoneFriendly(page);
	await shot(page, 'score');

	await choose(page, 'Mood');
	await expectPhoneFriendly(page);
	await shot(page, 'account');
	await page.goto('/t/restaurants');

	await expect(rows(page).getByTestId('rating')).toHaveText(MOODS);
	await expect(rows(page).getByTestId('score')).toHaveCount(0);
	// The mood takes the score's place, not the rank's.
	await expect(rows(page).getByTestId('rank')).toHaveText(['1', '2', '3', '4', '5']);
	await expect(rows(page).first().locator('svg')).toBeVisible();
	await shot(page, 'mood');

	await choose(page, 'Score');
	await page.goto('/t/restaurants');
	await expect(rows(page).getByTestId('rating')).toHaveText(SCORES);
});

test('a list too short for scores shows moods to everyone', async ({ page, app, user }) => {
	await ranked(app, user, LIST.slice(1, 5));
	await page.goto('/t/restaurants');
	expect(await ratings(page)).toEqual(MOODS.slice(1));

	await page.getByRole('link', { name: /Slice House/ }).click();
	await expect(page.getByRole('heading', { name: 'Slice House' })).toBeVisible();
	await expect(page.getByText('#1 of 4 on your list')).toBeVisible();
	await expect(page.getByTestId('rating')).toHaveText('Positive');
});

test('the setting applies to other people’s lists, Compare, item pages and results', async ({
	page,
	app,
	user
}) => {
	const items = await ranked(app, user);
	const robin = await person(app.db, 'robin', 'Robin');
	await seedRank(app.db, robin, items[4]!, 'liked');
	for (const item of items.slice(0, 4)) await seedRank(app.db, robin, item, 'fine');
	const compare = `/t/restaurants?tab=compare&with=${robin.id}`;
	const shared = () => page.getByTestId('shared').getByRole('row');

	await page.goto(compare);
	await expect(shared().nth(1)).toHaveText(/Thai Garden\s*#1\s*10\.0\s*#2\s*6\.6/);
	expect(await theirs(page)).toEqual(['10.0', '6.6', '5.5', '4.5', '3.4']);
	// Yours is below on each card, by the same setting.
	await expect(page.getByTestId('ranked').getByTestId('rating').nth(1)).toHaveText('3.3');

	await choose(page, 'Mood');
	await page.goto(compare);
	await expect(shared().nth(1)).toHaveText(/Thai Garden\s*#1\s*Positive\s*#2\s*Neutral/);
	expect(await theirs(page)).toEqual(['Positive', 'Neutral', 'Neutral', 'Neutral', 'Neutral']);
	await expect(page.getByTestId('score')).toHaveCount(0);
	await expectPhoneFriendly(page);
	await shot(page, 'compare-mood');

	// The exact rank stays on the item's page, for you and for others.
	await page.goto(`/t/restaurants/item/${items[0]!.id}`);
	await expect(page.getByText('#1 of 5 on your list')).toBeVisible();
	await expect(page.getByText('#2 of 5', { exact: true })).toBeVisible();
	expect(await ratings(page)).toEqual(['Positive', 'Neutral']);
	await shot(page, 'item-mood');

	await page.getByRole('link', { name: 'Re-rank' }).click();
	await feel(page, 'Liked it');
	await answerAll(page, 'Thai Garden', ['Thai Garden', 'Slice House']);
	await expect(page.getByTestId('placed').getByTestId('rating')).toHaveText('Positive');
	await shot(page, 'placed-mood');

	// Nobody's data or choice but one's own has changed.
	expect((await app.db.select().from(users)).map((u) => u.ratingDisplay).sort()).toEqual([
		'mood',
		'score'
	]);
});

test('the setting can be changed by keyboard and without a script', async ({
	page,
	app,
	user,
	browser
}) => {
	await ranked(app, user);
	await page.goto('/account');
	await page.getByRole('radio', { name: 'Score' }).focus();
	await page.keyboard.press('ArrowDown');
	await expect(page.getByRole('radio', { name: 'Mood' })).toBeChecked();
	await page.keyboard.press('Enter');
	await expect(page.getByRole('status')).toHaveText('Saved.');
	await expect(page.getByRole('radio', { name: 'Mood' })).toBeChecked();

	const context = await browser.newContext({
		javaScriptEnabled: false,
		storageState: await page.context().storageState()
	});
	const plain = await context.newPage();
	await plain.goto(`${app.url}/account`);
	await plain.getByRole('radio', { name: 'Score' }).check();
	await plain.getByRole('button', { name: 'Save ratings' }).click();
	await expect(plain.getByRole('radio', { name: 'Score' })).toBeChecked();
	await plain.goto(`${app.url}/t/restaurants`);
	await expect(plain.getByTestId('score').first()).toHaveText('10.0');
	await context.close();
});
