/** Finding something on a list by typing part of it. */
import { eq } from 'drizzle-orm';
import type { Page } from '@playwright/test';
import { items, rankings, wants, type User } from '#lib/server/db/schema.ts';
import { addWant } from '#lib/server/wants.ts';
import { expect, expectPhoneFriendly, shot, test, type App } from './support/app';
import { person, seedItem, seedRank, topicBySlug } from './support/seed';

const PLACES: [name: string, city: string, cuisine: string][] = [
	['Thai Garden', 'Springfield', 'Thai'],
	['Café Olé', 'Shelbyville', 'Spanish'],
	['Slice House', 'Springfield', 'Pizza'],
	['Bangkok Corner', 'Shelbyville', 'Thai'],
	['Soup Cart', 'Springfield', 'Soup'],
	['Grease Pit', 'Ogdenville', 'Burgers'],
	['Noodle Bar', 'Springfield', 'Noodles'],
	['Taco Town', 'Shelbyville', 'Mexican'],
	['The Dosa Spot', 'Springfield', 'Indian'],
	['Bread & Butter', 'Ogdenville', 'Bakery']
];

async function ranked(app: App, user: User, places = PLACES) {
	for (const [name, city, cuisine] of places) {
		await seedRank(app.db, user, await seedItem(app.db, user, name, { city, cuisine }));
	}
}

const box = (page: Page) => page.getByRole('searchbox', { name: 'Search' });
const names = (page: Page, list = 'ranked') =>
	page.getByTestId(list).getByRole('listitem').getByTestId('name');
const matches = (page: Page) => page.getByTestId('matches');

test('narrows a list as you type, keeping ratings and order', async ({ page, app, user }) => {
	await ranked(app, user);
	await page.goto('/t/restaurants');

	await box(page).fill('cafe ole');
	await expect(names(page)).toHaveText(['Café Olé']);
	await expect(matches(page)).toHaveText('1 match.');
	await box(page).fill('shelby');
	await expect(names(page)).toHaveText(['Café Olé', 'Bangkok Corner', 'Taco Town']);
	await expect(matches(page)).toHaveText('3 matches.');
	// Its score is still the one it has in the whole list.
	await expect(page.getByTestId('ranked').getByRole('listitem').first()).toContainText('9.6');
	await expectPhoneFriendly(page);
	await shot(page, 'search');

	await page.getByRole('button', { name: 'Clear search' }).click();
	await expect(names(page)).toHaveCount(10);
	await expect(box(page)).toBeFocused();
	await box(page).fill('thai');
	await page.keyboard.press('Escape');
	await expect(box(page)).toHaveValue('');
	await expect(names(page)).toHaveCount(10);
	await expect(page).not.toHaveURL(/q=/);
});

test('works with filters and the sort, and is kept on the way back', async ({
	page,
	app,
	user
}) => {
	await ranked(app, user);
	await page.goto('/t/restaurants');

	await box(page).fill('thai');
	await page.getByLabel('City').selectOption('Shelbyville');
	await expect(page).toHaveURL(/f\.city=Shelbyville/);
	await expect(names(page)).toHaveText(['Bangkok Corner']);
	await expect(box(page)).toHaveValue('thai');
	await page.getByLabel('City').selectOption('');
	await page.getByLabel('Sort').selectOption({ label: 'Newest first' });
	await expect(names(page)).toHaveText(['Bangkok Corner', 'Thai Garden']);

	// Typed and tapped at once: the search is in the address before anything else happens.
	await box(page).fill('corner');
	await page.getByRole('link', { name: /Bangkok Corner/ }).click();
	await expect(page.getByRole('heading', { name: 'Bangkok Corner' })).toBeVisible();
	await page.goBack();
	await expect(box(page)).toHaveValue('corner');
	await expect(names(page)).toHaveText(['Bangkok Corner']);
	await expect(page.getByLabel('Sort')).toHaveValue('newest');

	// The tab itself starts again.
	await page.getByRole('navigation', { name: 'Lists' }).getByRole('link', { name: 'Been' }).click();
	await expect(box(page)).toHaveValue('');
	await expect(names(page)).toHaveCount(10);
});

test('offers to add what was not found, with the name filled in', async ({ page, app, user }) => {
	await ranked(app, user);
	await page.goto('/t/restaurants');
	await box(page).fill('Fish & Chips');
	await expect(names(page)).toHaveCount(0);
	await expect(matches(page)).toHaveText('No matches.');

	await page.getByRole('link', { name: 'Add “Fish & Chips”' }).click();

	await expect(page.getByLabel('Name')).toHaveValue('Fish & Chips');
	await page.getByRole('button', { name: 'Rank it' }).click();
	await expect(page.getByRole('heading', { name: 'How was it?' })).toBeVisible();
});

test('is there from 10 items up, counting the whole list', async ({ page, app, user }) => {
	await ranked(app, user, PLACES.slice(0, 9));
	await page.goto('/t/restaurants?q=thai');
	await expect(names(page)).toHaveCount(9);
	await expect(box(page)).toHaveCount(0);

	await ranked(app, user, PLACES.slice(9));
	await page.goto('/t/restaurants?f.city=Ogdenville');
	await expect(names(page)).toHaveCount(2);
	await expect(box(page)).toBeVisible();
});

test('searches the want list and another person’s list', async ({ page, app, user }) => {
	const robin = await person(app.db, 'robin', 'Robin');
	await ranked(app, robin, [...PLACES, ['Pie Shop', 'Springfield', 'Pies']]);
	for (const item of await app.db.select().from(items)) await addWant(app.db, user.id, item.id);

	await page.goto('/t/restaurants?tab=want');
	await box(page).fill('dosa');
	await expect(names(page, 'wanted')).toHaveText(['The Dosa Spot']);
	await page.getByRole('button', { name: 'Remove The Dosa Spot' }).click();
	await expect(matches(page)).toHaveText('No matches.');
	await expect(box(page)).toHaveValue('dosa');
	expect(await app.db.select().from(wants)).toHaveLength(10);

	await page.goto(`/t/restaurants?tab=compare&with=${robin.id}`);
	await box(page).fill('thai');
	await expect(names(page)).toHaveText(['Thai Garden', 'Bangkok Corner']);
});

test('finds a film by its original title', async ({ page, app, user }) => {
	for (let i = 0; i < 10; i++) {
		await seedRank(app.db, user, await seedItem(app.db, user, `Film ${i}`, {}, 'movies'));
	}
	await app.db
		.update(items)
		.set({ originalTitle: 'Sen to Chihiro' })
		.where(eq(items.name, 'Film 4'));
	await page.goto('/t/movies');
	await box(page).fill('chihiro');
	await expect(names(page)).toHaveText(['Film 4']);
});

test('submits with the filters without a script', async ({ page, app, user, browser }) => {
	await ranked(app, user);
	await page.goto('/');
	const context = await browser.newContext({
		javaScriptEnabled: false,
		viewport: { width: 390, height: 844 },
		storageState: await page.context().storageState()
	});
	const plain = await context.newPage();
	await plain.goto(`${app.url}/t/restaurants`);

	await box(plain).fill('thai');
	await plain.getByLabel('City').selectOption('Shelbyville');
	await plain.getByRole('button', { name: 'Apply' }).click();

	await expect(plain).toHaveURL(/q=thai/);
	await expect(names(plain)).toHaveText(['Bangkok Corner']);
	await expect(box(plain)).toHaveValue('thai');
	await context.close();
});

test('stays quick with 1,000 items', async ({ page, app, user }) => {
	const topic = await topicBySlug(app.db, 'restaurants');
	const made = await app.db
		.insert(items)
		.values(
			Array.from({ length: 1000 }, (_, i) => ({
				topicId: topic.id,
				name: `Place number ${i}`,
				nameKey: `place number ${i}`,
				fields: { city: `City ${i % 7}` },
				createdBy: user.id
			}))
		)
		.returning({ id: items.id });
	await app.db.insert(rankings).values(
		made.map(({ id }, position) => ({
			userId: user.id,
			topicId: topic.id,
			itemId: id,
			bucket: 'liked' as const,
			position
		}))
	);
	await page.goto('/t/restaurants');
	await expect(names(page)).toHaveCount(1000);

	// Each keystroke, from the key to the list on screen.
	const times = await box(page).evaluate(async (input: HTMLInputElement) => {
		const taken: number[] = [];
		for (const value of ['p', 'pl', 'number 99', 'number 999', 'number 99', 'p', '', 'zzz', '']) {
			const before = performance.now();
			input.value = value;
			input.dispatchEvent(new Event('input', { bubbles: true }));
			await new Promise((done) => requestAnimationFrame(() => setTimeout(done, 0)));
			taken.push(performance.now() - before);
		}
		return taken;
	});
	console.log(`keystrokes with 1,000 items, ms: ${times.map(Math.round).join(' ')}`);
	// Far above what it takes here: a slow machine passes, work that grows with the square does not.
	expect(Math.max(...times)).toBeLessThan(500);
});

test('the screens with nothing found, and with your own among suggestions', async ({
	page,
	app,
	user
}) => {
	await ranked(app, user);
	await page.goto('/t/restaurants');
	await box(page).fill('Fish & Chips');
	await expectPhoneFriendly(page);
	await shot(page, 'search-none');

	await page.goto('/t/restaurants/add?name=Thai%20Garden');
	await expect(page.getByRole('link', { name: /Thai Garden.*Yours.*10\.0/ })).toBeVisible();
	await shot(page, 'suggestion');
});
