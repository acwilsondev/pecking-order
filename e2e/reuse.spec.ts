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
import { answerAll, feel, question } from './support/flow';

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

const slow = (page: Page, ms: number) =>
	page.route('**/__data.json*', async (request) => {
		await new Promise((done) => setTimeout(done, ms));
		await request.continue();
	});

const noteOf = async (db: Db, itemId: string) =>
	(await db.select().from(rankings).where(eq(rankings.itemId, itemId)))[0]!.note;

/** Ranks the item again from its page, leaving the result screen with its note and date. */
async function rankAgain(page: Page, name: string) {
	await page.getByRole('link', { name: new RegExp(name) }).click();
	await page.getByRole('link', { name: 'Re-rank' }).click();
	await feel(page, 'Liked it');
	await answerAll(page, name, ['Alpha', 'Beta']);
}

/** Whatever is now on screen for Alpha, finishing it and saving must store Alpha's own note. */
async function saveOnAlpha(page: Page, db: Db, alpha: Item) {
	await expect(page).toHaveURL(new RegExp(`/rank/${alpha.id}`));
	await expect(question(page, 'How was it?')).toBeVisible();
	await expect(page.getByText('Alpha', { exact: true })).toBeVisible();
	await feel(page, 'Liked it');
	await answerAll(page, 'Alpha', ['Alpha', 'Beta']);
	await expect(page.getByLabel('Note')).toHaveValue('note of Alpha');
	await expect(page.getByLabel('Date')).toHaveValue('2025-01-01');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByRole('status')).toHaveText('Saved.');
	expect(await noteOf(db, alpha.id)).toBe('note of Alpha');
}

test('a rank screen starts over for another item, jumping back in history', async ({
	page,
	app,
	user
}) => {
	const alpha = await ranked(app.db, user, 'Alpha', 'Springfield');
	await ranked(app.db, user, 'Beta', 'Shelbyville');
	await page.goto('/t/restaurants');
	await rankAgain(page, 'Alpha');
	await page.getByRole('link', { name: 'Back to Restaurants' }).click();
	await rankAgain(page, 'Beta');
	await page.getByLabel('Note').fill('words about Beta');
	await page.getByLabel('Date').fill('2026-02-02');

	await page.evaluate(() => history.go(-3));

	await saveOnAlpha(page, app.db, alpha);
});

test('a rank screen starts over for another item, going back twice', async ({
	page,
	app,
	user
}) => {
	const alpha = await ranked(app.db, user, 'Alpha', 'Springfield');
	await page.goto('/t/restaurants');
	await page.getByRole('link', { name: /Alpha/ }).click();
	await page.getByRole('link', { name: 'Re-rank' }).click();
	await feel(page, 'Liked it');
	await expect(page.getByTestId('placed')).toBeVisible();
	await page.getByRole('link', { name: 'Add another' }).click();
	await page.getByLabel('Name').fill('Beta');
	await page.getByRole('button', { name: 'Rank it' }).click();
	await feel(page, 'Liked it');
	await answerAll(page, 'Beta', ['Alpha', 'Beta']);
	await page.getByLabel('Note').fill('words about Beta');
	await slow(page, 600);

	await page.goBack({ waitUntil: 'commit' });
	await page.goBack({ waitUntil: 'commit' });

	await saveOnAlpha(page, app.db, alpha);
});

// Going back changes the address at once and the page only when its data is here. A form still on
// screen would send to the address: another item's.
for (const [screen, open] of [
	[
		'an item page',
		async (page: Page, name: string) => {
			await page.getByRole('link', { name: new RegExp(name) }).click();
			await expect(heading(page, name)).toBeVisible();
		}
	],
	['a rank screen', rankAgain]
] as const) {
	test(`a Save tapped while ${screen} is being left stores nothing on the other item`, async ({
		page,
		app,
		user
	}) => {
		const alpha = await ranked(app.db, user, 'Alpha', 'Springfield');
		await ranked(app.db, user, 'Beta', 'Shelbyville');
		await page.goto('/t/restaurants');
		await open(page, 'Alpha');
		await page
			.getByRole('link', {
				name: screen === 'a rank screen' ? 'Back to Restaurants' : '← Restaurants'
			})
			.click();
		await open(page, 'Beta');
		await page.getByLabel('Note').fill('words about Beta');
		const save = await page.getByRole('button', { name: 'Save', exact: true }).boundingBox();
		await slow(page, 1500);

		await page.evaluate((steps) => history.go(steps), screen === 'a rank screen' ? -3 : -2);
		await expect(page).toHaveURL(new RegExp(alpha.id), { timeout: 1000 });
		await page.mouse.click(save!.x + save!.width / 2, save!.y + save!.height / 2);
		await page.waitForTimeout(2500);

		expect(await noteOf(app.db, alpha.id)).toBe('note of Alpha');
	});
}

test('what was typed or picked for one topic is not carried to another’s add screen', async ({
	page,
	user
}) => {
	expect(user).toBeTruthy();
	await page.goto('/t/movies');
	await page.getByRole('link', { name: 'Add', exact: true }).click();
	await expect(heading(page, 'Add to Movies')).toBeVisible();
	await page.getByRole('link', { name: 'Pecking Order' }).click();
	await page.getByRole('link', { name: /Restaurants/ }).click();
	await page.getByRole('link', { name: 'Add', exact: true }).click();
	await page.getByLabel('Name').fill('Corner Diner');
	await page.getByLabel('City').fill('Springfield');

	await page.evaluate(() => history.go(-3));

	await expect(heading(page, 'Add to Movies')).toBeVisible();
	await expect(page.getByLabel('Name')).toHaveValue('');
});

// A tap on a header link while a jump is loading starts another navigation. The address still names
// where the jump went, and the screen is still the old one.
for (const link of ['Account', 'Pecking Order']) {
	test(`the old screen stays unusable when “${link}” is tapped during a jump back`, async ({
		page,
		app,
		user
	}) => {
		const alpha = await ranked(app.db, user, 'Alpha', 'Springfield');
		await ranked(app.db, user, 'Beta', 'Shelbyville');
		await page.goto('/t/restaurants');
		await page.getByRole('link', { name: /Alpha/ }).click();
		await expect(heading(page, 'Alpha')).toBeVisible();
		await page.getByRole('link', { name: '← Restaurants' }).click();
		await page.getByRole('link', { name: /Beta/ }).click();
		await page.getByLabel('Note').fill('words about Beta');
		await slow(page, 1500);

		await page.evaluate(() => history.go(-2));
		await expect(page).toHaveURL(new RegExp(alpha.id), { timeout: 1000 });
		await page.getByRole('link', { name: link }).click();
		// Long enough for the tap to have started its own navigation, not for it to have ended.
		await page.waitForTimeout(400);

		await expect(page.locator('main')).toHaveAttribute('inert', '');
		const save = await page.getByRole('button', { name: 'Save', exact: true }).boundingBox();
		await page.mouse.click(save!.x + save!.width / 2, save!.y + save!.height / 2);
		await page.waitForTimeout(2000);
		expect(await noteOf(app.db, alpha.id)).toBe('note of Alpha');
		// And nothing stays unusable once it has arrived.
		await expect(page.locator('main')).not.toHaveAttribute('inert');
	});
}

test('a screen is usable again after jumps that end early', async ({ page, app, user }) => {
	await ranked(app.db, user, 'Alpha', 'Springfield');
	await page.goto('/t/restaurants');
	await page.getByRole('link', { name: /Alpha/ }).click();
	await expect(heading(page, 'Alpha')).toBeVisible();
	await slow(page, 800);

	// Back, and forward again before it has loaded.
	await page.goBack({ waitUntil: 'commit' });
	await page.goForward({ waitUntil: 'commit' });
	await expect(heading(page, 'Alpha')).toBeVisible();
	await expect(page.locator('main')).not.toHaveAttribute('inert');
	await page.waitForTimeout(1500);
	await expect(page.locator('main')).not.toHaveAttribute('inert');

	// Back, then the link to where one already is.
	await page.goBack({ waitUntil: 'commit' });
	await page.getByRole('link', { name: 'Pecking Order' }).click();
	await expect(heading(page, 'What are you ranking?')).toBeVisible();
	await expect(page.locator('main')).not.toHaveAttribute('inert');
});

for (const [screen, path, name] of [
	['the arena', '/t/restaurants/arena', 'Which do you prefer?'],
	['a rank screen', '/t/restaurants/rank/', 'How was it?']
] as const) {
	test(`going back to ${screen} puts the focus on its heading`, async ({ page, app, user }) => {
		const alpha = await ranked(app.db, user, 'Alpha', 'Springfield');
		await ranked(app.db, user, 'Beta', 'Shelbyville');
		await page.goto('/t/restaurants');
		await page.goto('/account');
		await page.goto(path.endsWith('/') ? `${path}${alpha.id}` : path);
		await expect(question(page, name)).toBeFocused();
		await page.getByRole('link', { name: 'Account' }).click();
		await expect(heading(page, 'Alex')).toBeVisible();
		await slow(page, 300);

		await page.goBack();

		await expect(question(page, name)).toBeFocused();
		await expect(page.locator('main')).not.toHaveAttribute('inert');
	});
}
