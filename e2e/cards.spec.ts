/** Rating or saving something straight from its card on somebody else's list. */
import { wants, type User } from '#lib/server/db/schema.ts';
import { deleteItem } from '#lib/server/items.ts';
import { setTopicArchived } from '#lib/server/topics.ts';
import { addWant } from '#lib/server/wants.ts';
import type { Page } from '@playwright/test';
import { expect, expectPhoneFriendly, shot, test, type App } from './support/app';
import { answerAll, feel, question } from './support/flow';
import { person, seedItem, seedRank, topicBySlug } from './support/seed';

/** Robin's five, of which you have rated one and saved one. */
async function theirList(app: App, user: User) {
	const robin = await person(app.db, 'robin', 'Robin');
	const items = [];
	for (const name of ['Thai Garden', 'Slice House', 'Corner Diner', 'Soup Cart', 'Grease Pit']) {
		const item = await seedItem(app.db, user, name);
		await seedRank(app.db, robin, item);
		items.push(item);
	}
	await seedRank(app.db, user, items[0]!);
	await addWant(app.db, user.id, items[1]!.id);
	return { robin, items, url: `/t/restaurants?tab=compare&with=${robin.id}` };
}

const card = (page: Page, name: string) =>
	page.getByTestId('ranked').getByRole('listitem').filter({ hasText: name });
const scrolled = (page: Page) => page.evaluate(() => window.scrollY);

test('each card shows your own state', async ({ page, app, user }) => {
	const { url } = await theirList(app, user);
	await page.goto(url);

	const rated = card(page, 'Thai Garden');
	await expect(rated).toContainText('Your rating');
	await expect(rated.getByTestId('rating')).toHaveText(['10.0', 'Positive']);
	await expect(rated.getByRole('button')).toHaveCount(0);
	await expect(rated.getByRole('link', { name: /^Rate this/ })).toHaveCount(0);

	const saved = card(page, 'Slice House');
	await expect(saved).toContainText('On your Want to try list');
	await expect(saved.getByRole('link', { name: 'Rate this: Slice House' })).toBeVisible();
	await expect(saved.getByRole('button', { name: 'Remove Slice House' })).toBeVisible();

	const neither = card(page, 'Corner Diner');
	await expect(neither.getByRole('link', { name: 'Rate this: Corner Diner' })).toBeVisible();
	await expect(neither.getByRole('button', { name: 'Want to try: Corner Diner' })).toHaveText(
		'Want to try'
	);
	await expectPhoneFriendly(page);
	await shot(page, 'cards');

	// The rest of the card still opens the item.
	await neither.click({ position: { x: 20, y: 20 } });
	await expect(question(page, 'Corner Diner')).toBeVisible();
});

test('saves for later and takes it off in place, by keyboard', async ({ page, app, user }) => {
	const { url } = await theirList(app, user);
	await page.goto(url);
	const want = page.getByRole('button', { name: 'Want to try: Grease Pit' });
	await want.focus();
	const at = await scrolled(page);
	expect(at).toBeGreaterThan(0);

	await page.keyboard.press('Enter');

	const remove = page.getByRole('button', { name: 'Remove Grease Pit' });
	await expect(remove).toBeFocused();
	await expect(card(page, 'Grease Pit')).toContainText('On your Want to try list');
	expect(await scrolled(page)).toBe(at);
	await expect(page).toHaveURL(new RegExp(`with=[^/]+$`));
	expect(await app.db.select().from(wants)).toHaveLength(2);

	await page.keyboard.press('Enter');
	await expect(page.getByRole('button', { name: 'Want to try: Grease Pit' })).toBeFocused();
	expect(await scrolled(page)).toBe(at);
	expect(await app.db.select().from(wants)).toHaveLength(1);
});

test('a second tap, landing on the button that took its place, changes nothing', async ({
	page,
	app,
	user
}) => {
	const { url } = await theirList(app, user);
	await page.goto(url);
	const want = page.getByRole('button', { name: 'Want to try: Corner Diner' });
	await want.dblclick();
	const remove = page.getByRole('button', { name: 'Remove Corner Diner' });
	await expect(remove).toBeVisible();
	const moved = (await remove.boundingBox())!;
	await page.mouse.click(moved.x + moved.width / 2, moved.y + moved.height / 2);
	await page.waitForTimeout(500);
	expect(await app.db.select().from(wants)).toHaveLength(2);

	// A moment later a tap is meant.
	await remove.click();
	await expect(want).toBeVisible();
	expect(await app.db.select().from(wants)).toHaveLength(1);
});

test('says so when the item was deleted meanwhile', async ({ page, app, user }) => {
	const { url, items } = await theirList(app, user);
	await page.goto(url);
	await deleteItem(app.db, user, items[4]!.id);

	await page.getByRole('button', { name: 'Want to try: Grease Pit' }).click();

	await expect(page.getByRole('alert')).toHaveText(
		'That has been deleted since this list was shown.'
	);
	await expect(page.getByRole('alert')).toBeInViewport();
	await expect(card(page, 'Grease Pit')).toHaveCount(0);
});

test('“Rate this” comes back to the same list', async ({ page, app, user }) => {
	const { url } = await theirList(app, user);
	await page.goto(url);

	await page.getByRole('link', { name: 'Rate this: Grease Pit' }).click();
	await feel(page, "Didn't like it");
	await expect(page.getByTestId('placed')).toBeVisible();
	// The note can still be saved on the way, and the way back is still there.
	await page.getByLabel('Note').fill('Never again.');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByRole('status')).toHaveText('Saved.');
	await page.getByRole('link', { name: 'Back to the list' }).click();

	await expect(page).toHaveURL(new RegExp(`${url.replace('?', '\\?')}#item-`));
	await expect(card(page, 'Grease Pit')).toContainText('Your rating');
	await expect(card(page, 'Grease Pit')).toBeInViewport();
});

test('will not return to an address outside the app', async ({ page, app, user }) => {
	const { items } = await theirList(app, user);
	await page.goto(`/t/restaurants/rank/${items[4]!.id}?from=//evil.example/x`);
	await feel(page, 'Liked it');
	await answerAll(page, 'Grease Pit', ['Grease Pit', 'Thai Garden']);

	await expect(page.getByRole('link', { name: 'Back to Restaurants' })).toHaveAttribute(
		'href',
		'/t/restaurants'
	);
	await expect(page.getByRole('link', { name: 'Back to the list' })).toHaveCount(0);
});

test('keeps a search when something is saved', async ({ page, app, user }) => {
	const { robin, url } = await theirList(app, user);
	for (const name of ['Noodle Bar', 'Taco Town', 'Dosa Spot', 'Bread', 'Pie Shop']) {
		await seedRank(app.db, robin, await seedItem(app.db, user, name));
	}
	await page.goto(url);
	await page.getByRole('searchbox', { name: 'Search' }).fill('taco');

	await page.getByRole('button', { name: 'Want to try: Taco Town' }).click();

	await expect(page.getByRole('button', { name: 'Remove Taco Town' })).toBeVisible();
	await expect(page.getByRole('searchbox', { name: 'Search' })).toHaveValue('taco');
	await expect(page.getByTestId('ranked').getByRole('listitem')).toHaveCount(1);
	// Ranking from here comes back to the search too.
	await expect(page.getByRole('link', { name: 'Rate this: Taco Town' })).toHaveAttribute(
		'href',
		/q%3Dtaco/
	);
});

test('saves for later and takes it off without a script', async ({ page, app, user, browser }) => {
	const { url } = await theirList(app, user);
	await page.goto('/');
	const context = await browser.newContext({
		javaScriptEnabled: false,
		viewport: { width: 390, height: 844 },
		storageState: await page.context().storageState()
	});
	const plain = await context.newPage();
	await plain.goto(`${app.url}${url}`);

	await plain.getByRole('button', { name: 'Want to try: Grease Pit' }).click();

	await expect(plain.getByRole('button', { name: 'Remove Grease Pit' })).toBeVisible();
	// Back at the card, not the top of the page.
	await expect(card(plain, 'Grease Pit')).toBeInViewport();
	await plain.getByRole('button', { name: 'Remove Grease Pit' }).click();
	await expect(plain.getByRole('button', { name: 'Want to try: Grease Pit' })).toBeVisible();
	await context.close();
});

test('an archived topic shows your state and no buttons', async ({ page, app, user }) => {
	const { url } = await theirList(app, user);
	await setTopicArchived(app.db, (await topicBySlug(app.db, 'restaurants')).id, true);
	await page.goto(url);

	await expect(card(page, 'Thai Garden')).toContainText('Your rating');
	await expect(card(page, 'Slice House')).toContainText('On your Want to try list');
	await expect(page.getByTestId('ranked').getByRole('button')).toHaveCount(0);
	await expect(page.getByRole('link', { name: /^Rate this/ })).toHaveCount(0);
});

test('keeps the page and says so when a save cannot reach the server', async ({
	page,
	context,
	app,
	user
}) => {
	const { url } = await theirList(app, user);
	await page.goto(url);
	const want = page.getByRole('button', { name: 'Want to try: Grease Pit' });
	await want.scrollIntoViewIfNeeded();
	const at = await scrolled(page);
	await context.setOffline(true);

	await want.click();

	const alert = card(page, 'Grease Pit').getByRole('alert');
	await expect(alert).toHaveText('Not saved. Check your connection and try again.');
	await page.waitForTimeout(500);
	expect(page.url()).toContain(url);
	await expect(page.getByTestId('ranked').getByRole('listitem')).toHaveCount(5);
	expect(await scrolled(page)).toBe(at);
	expect(await app.db.select().from(wants)).toHaveLength(1);
	await expectPhoneFriendly(page);
	await shot(page, 'cards-offline');

	// Back in reach, the same button saves and the message goes.
	await context.setOffline(false);
	await want.click();
	await expect(page.getByRole('button', { name: 'Remove Grease Pit' })).toBeVisible();
	await expect(alert).toHaveCount(0);
	expect(await app.db.select().from(wants)).toHaveLength(2);
});

test('a slow save leaves the focus where the person has since put it', async ({
	page,
	app,
	user
}) => {
	const { robin, url } = await theirList(app, user);
	for (const name of ['Noodle Bar', 'Taco Town', 'Dosa Spot', 'Bread', 'Pie Shop']) {
		await seedRank(app.db, robin, await seedItem(app.db, user, name));
	}
	await page.goto(url);
	await page.route('**/*', async (route) => {
		if (route.request().method() === 'POST') await new Promise((done) => setTimeout(done, 700));
		await route.continue();
	});
	const box = page.getByRole('searchbox', { name: 'Search' });

	await page.getByRole('button', { name: 'Want to try: Corner Diner' }).click();
	await box.click();
	await box.pressSequentially('spot', { delay: 300 });

	await expect(box).toBeFocused();
	await expect(box).toHaveValue('spot');
	expect(await app.db.select().from(wants)).toHaveLength(2);
	// And the card did change, out of sight.
	await box.fill('');
	await expect(page.getByRole('button', { name: 'Remove Corner Diner' })).toBeVisible();
});
