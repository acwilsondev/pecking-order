import { items, rankings, wants } from '#lib/server/db/schema.ts';
import { expect, expectPhoneFriendly, shot, signInAs, test } from './support/app';
import { person, seedItem, seedRank } from './support/seed';
import { feel, question } from './support/flow';

test('typing finds what is already there, on your list or not', async ({ page, app, user }) => {
	const other = await person(app.db, 'robin', 'Robin');
	const mine = await seedItem(app.db, user, 'Joe’s Pizza', { city: 'Springfield' });
	await seedRank(app.db, user, mine);
	await seedItem(app.db, other, 'Pizza Palace', { cuisine: 'Pizza' });

	await page.goto('/t/restaurants/add');
	const name = page.getByLabel('Name');
	await name.pressSequentially('pizz');
	const suggestions = page.getByRole('region', { name: 'Suggestions' });
	await expect(suggestions.getByRole('listitem')).toHaveCount(2);
	await expect(
		suggestions.getByRole('link', { name: /Joe’s Pizza.*Yours.*Positive/ })
	).toBeVisible();
	await expect(page.getByRole('status')).toHaveText('2 suggestions.');
	await expectPhoneFriendly(page);
	await shot(page, '10-suggestions');

	// Something not on the list yet: rank it or keep it for later.
	await suggestions.getByRole('button', { name: /Pizza Palace/ }).click();
	await expect(page.getByTestId('chosen')).toContainText('Pizza Palace');
	await expect(page.getByLabel('Name')).toHaveCount(0);
	await expectPhoneFriendly(page);
	await shot(page, '11-chosen');
	await page.getByRole('button', { name: 'Choose something else' }).click();
	await expect(name).toHaveValue('pizz');

	await suggestions.getByRole('button', { name: /Pizza Palace/ }).click();
	await page.getByRole('button', { name: 'Want to try' }).click();
	await expect(page).toHaveURL(/tab=want/);
	expect(await app.db.select().from(wants)).toHaveLength(1);
	expect(await app.db.select().from(items)).toHaveLength(2);

	await page.goto('/t/restaurants/add');
	await name.pressSequentially('joes piza');
	await suggestions.getByRole('link', { name: /Joe’s Pizza/ }).click();
	await expect(page).toHaveURL(new RegExp(`/item/${mine.id}$`));
});

test('suggestions work by keyboard, and adding by hand stays on offer', async ({
	page,
	app,
	user
}) => {
	await seedItem(app.db, user, 'Noodle Bar');
	await page.goto('/t/restaurants/add');
	const name = page.getByLabel('Name');
	await name.focus();
	await page.keyboard.type('noodle');
	const suggestion = page.getByRole('button', { name: /Noodle Bar/ });
	await expect(suggestion).toBeVisible();
	await page.keyboard.press('Tab');
	await expect(suggestion).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(page.getByRole('button', { name: 'Rank it' })).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(question(page, 'How was it?')).toBeVisible();
	await feel(page, 'Liked it');
	await expect(page.getByTestId('placed')).toBeVisible();
	expect(await app.db.select().from(rankings)).toHaveLength(1);

	await page.goto('/t/restaurants/add');
	await name.pressSequentially('Noodle Nook');
	await page.getByRole('button', { name: 'Add “Noodle Nook” by hand' }).click();
	await expect(page.getByRole('region', { name: 'Suggestions' })).toHaveCount(0);
	await expect(page.getByLabel('City')).toBeFocused();
	await page.getByRole('button', { name: 'Rank it' }).click();
	await expect(question(page, 'How was it?')).toBeVisible();
	expect(await app.db.select().from(items)).toHaveLength(2);
});

test('adding by hand works with JavaScript off', async ({ browser, app, user }) => {
	const context = await browser.newContext({ javaScriptEnabled: false, baseURL: app.url });
	await signInAs(context, app, user);
	const page = await context.newPage();
	await page.goto('/t/restaurants/add');
	await page.getByLabel('Name').fill('Plain Diner');
	await page.getByRole('button', { name: 'Want to try' }).click();
	await expect(page).toHaveURL(/tab=want/);
	expect(await app.db.select().from(items)).toHaveLength(1);
	await context.close();
});

test('Enter with suggestions on screen goes to adding by hand, and only then adds', async ({
	page,
	app,
	user
}) => {
	await seedItem(app.db, user, 'Noodle Bar');
	await page.goto('/t/restaurants/add');
	const name = page.getByLabel('Name');
	await name.pressSequentially('Noodle Ba');
	const suggestions = page.getByRole('region', { name: 'Suggestions' });
	await expect(suggestions).toBeVisible();

	await name.press('Enter');

	await expect(suggestions).toHaveCount(0);
	await expect(page.getByLabel('City')).toBeFocused();
	await expect(page).toHaveURL(/\/add$/);
	expect(await app.db.select().from(items)).toHaveLength(1);

	await page.keyboard.press('Enter');
	await expect(question(page, 'How was it?')).toBeVisible();
	expect(await app.db.select().from(items)).toHaveLength(2);
});

test('the add box stays usable when searches are limited', async ({ page, app, user }) => {
	expect(user).toBeTruthy();
	await page.goto('/t/restaurants/add');
	// One at a time, so it is the limit that answers and not the two-at-once gate.
	await expect
		.poll(async () => (await page.request.get('/t/restaurants/suggest?q=xx')).status(), {
			intervals: [0],
			timeout: 9000
		})
		.toBe(429);

	await page.getByLabel('Name').pressSequentially('Late Diner');
	await expect(
		page.getByText('Too many searches. Wait a few seconds.', { exact: true })
	).toBeVisible();
	await shot(page, '32-limited');
	await page.getByRole('button', { name: 'Add “Late Diner” by hand' }).click();
	await page.getByRole('button', { name: 'Rank it' }).click();
	await expect(question(page, 'How was it?')).toBeVisible();
	expect(await app.db.select().from(items)).toHaveLength(1);
});

test('an Enter quicker than the suggestions does not add the half-typed name', async ({
	page,
	app,
	user
}) => {
	await seedItem(app.db, user, 'Noodle Bar');
	await page.goto('/t/restaurants/add');
	const name = page.getByLabel('Name');
	await name.pressSequentially('Noodle Ba');
	await name.press('Enter');

	await expect(page.getByLabel('City')).toBeFocused();
	await expect(page).toHaveURL(/\/add$/);
	expect(await app.db.select().from(items)).toHaveLength(1);
});

test('Enter adds at once when the search finds nothing', async ({ page, app, user }) => {
	expect(user).toBeTruthy();
	await page.goto('/t/restaurants/add');
	const name = page.getByLabel('Name');
	await name.pressSequentially('Brand New Place');
	await expect(page.getByRole('status')).toHaveText('0 suggestions.');
	await name.press('Enter');
	await expect(question(page, 'How was it?')).toBeVisible();
	expect(await app.db.select().from(items)).toHaveLength(1);
});

test('Enter adds at once when the search fails', async ({ page, app, user }) => {
	expect(user).toBeTruthy();
	await page.route('**/suggest?*', (route) => route.abort());
	await page.goto('/t/restaurants/add');
	const name = page.getByLabel('Name');
	const failed = page.waitForEvent('requestfailed');
	await name.pressSequentially('Offline Place');
	await failed;
	await name.press('Enter');
	await expect(question(page, 'How was it?')).toBeVisible();
	expect(await app.db.select().from(items)).toHaveLength(1);
});
