import { items, rankings, wants } from '#lib/server/db/schema.ts';
import { setTopicArchived } from '#lib/server/topics.ts';
import { addWant } from '#lib/server/wants.ts';
import { expect, expectPhoneFriendly, shot, signInAs, test } from './support/app';
import { answerAll, feel, question, rankedRows } from './support/flow';
import { person, seedItem, seedRank, topicBySlug } from './support/seed';

const names = async (page: Parameters<typeof rankedRows>[0]) =>
	(await rankedRows(page)).map((row) => row[0]);

test('filters a list by an extra field', async ({ page, app, user }) => {
	for (const [name, cuisine] of [
		['Thai Garden', 'Thai'],
		['Slice House', 'Pizza'],
		['Bangkok Corner', 'Thai']
	] as const) {
		await seedRank(app.db, user, await seedItem(app.db, user, name, { cuisine }));
	}
	await page.goto('/t/restaurants');

	await page.getByLabel('Cuisine').selectOption('Thai');
	await expect(page.getByTestId('ranked').getByRole('listitem')).toHaveCount(2);
	// Ratings stay those of the whole list: too short for scores, so moods.
	await expect(page.getByTestId('ranked').getByTestId('rating')).toHaveText([
		'Positive',
		'Positive'
	]);
	expect(await names(page)).toEqual(['Thai Garden', 'Bangkok Corner']);
	await expectPhoneFriendly(page);
	await shot(page, '10-filtered');

	await page.getByLabel('Cuisine').selectOption('');
	await expect(page.getByTestId('ranked').getByRole('listitem')).toHaveCount(3);
});

test('ranks an item from the want list, which then leaves it', async ({ page, app, user }) => {
	await seedRank(app.db, user, await seedItem(app.db, user, 'Old Favourite'));
	const wanted = await seedItem(app.db, user, 'New Place', { city: 'Springfield' });
	await addWant(app.db, user.id, wanted.id);
	const other = await seedItem(app.db, user, 'Maybe Later');
	await addWant(app.db, user.id, other.id);

	await page.goto('/t/restaurants');
	await page.getByRole('link', { name: 'Want to try' }).click();
	await expect(page.getByTestId('wanted').getByRole('listitem')).toHaveCount(2);
	await expectPhoneFriendly(page);
	await shot(page, '11-want');

	await page.getByRole('link', { name: 'Rank New Place' }).click();
	await feel(page, 'Liked it');
	await answerAll(page, 'New Place', ['New Place', 'Old Favourite']);
	await page.goto('/t/restaurants?tab=want');
	await expect(page.getByTestId('wanted').getByRole('listitem')).toHaveCount(1);

	await page.getByRole('button', { name: 'Remove Maybe Later' }).click();
	await expect(page.getByText('Nothing saved for later')).toBeVisible();
	await shot(page, '12-want-empty');
	expect(await app.db.select().from(wants)).toEqual([]);
});

test('edits a note, re-ranks and removes', async ({ page, app, user }) => {
	for (const name of ['First', 'Second']) {
		await seedRank(app.db, user, await seedItem(app.db, user, name));
	}
	await page.goto('/t/restaurants');
	await page.getByRole('link', { name: /Second/ }).click();
	await expect(question(page, 'Second')).toBeVisible();

	await page.getByLabel('Note').fill('Better at lunch.');
	await page.getByLabel('Date').fill('2026-02-03');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByRole('status')).toContainText('Saved');
	await page.reload();
	await expect(page.getByLabel('Note')).toHaveValue('Better at lunch.');
	await expect(page.getByLabel('Date')).toHaveValue('2026-02-03');
	// Both Save buttons read apart, though one shows only "Save".
	await page.getByText('Edit details').click();
	await expect(page.getByRole('button', { name: /^Save/ })).toHaveText(['Save', 'Save details']);
	await expectPhoneFriendly(page);
	await shot(page, '13-item');

	await page.getByRole('link', { name: 'Re-rank' }).click();
	await feel(page, 'Liked it');
	await answerAll(page, 'Second', ['Second', 'First']);
	await page.goto('/t/restaurants');
	expect(await names(page)).toEqual(['Second', 'First']);
	await expect(page.getByTestId('ranked')).toContainText('Better at lunch.');

	await page.getByRole('link', { name: /Second/ }).click();
	await page.getByText('Remove from my list').click();
	await page.getByRole('button', { name: 'Yes, remove it' }).click();
	await expect(page.getByRole('link', { name: 'Rank it' })).toBeVisible();
	await page.goto('/t/restaurants');
	expect(await names(page)).toEqual(['First']);
});

test('edits and deletes an item', async ({ page, app, user }) => {
	const item = await seedItem(app.db, user, 'Tpyo Cafe');
	await page.goto(`/t/restaurants/item/${item.id}`);

	await page.getByText('Edit details').click();
	await page.getByLabel('Name').fill('Typo Cafe');
	await page.getByLabel('City').fill('Springfield');
	await page.getByRole('button', { name: 'Save details' }).click();
	await expect(question(page, 'Typo Cafe')).toBeVisible();
	await expect(page.getByTestId('fields')).toHaveText('Springfield');

	await page.getByText('Delete item').click();
	await page.getByRole('button', { name: 'Yes, delete it' }).click();
	await expect(page).toHaveURL(/\/t\/restaurants$/);
	expect(await app.db.select().from(items)).toEqual([]);
});

test('shows another person’s list and what you both ranked', async ({ page, app, user }) => {
	const robin = await person(app.db, 'robin', 'Robin');
	const shared = await seedItem(app.db, user, 'Both Know It');
	const second = await seedItem(app.db, user, 'Also Both');
	const theirs = await seedItem(app.db, user, 'Only Robin');
	await seedRank(app.db, user, shared);
	await seedRank(app.db, user, second);
	await seedRank(app.db, robin, second);
	await seedRank(app.db, robin, theirs);
	await seedRank(app.db, robin, shared);

	await page.goto('/t/restaurants');
	await page.getByRole('link', { name: 'Compare' }).click();
	await page.getByRole('link', { name: 'Robin' }).click();

	const both = page.getByTestId('shared').getByRole('row');
	await expect(both).toHaveText([
		/You\s*Robin/,
		/Both Know It\s*#1\s*Positive\s*#3\s*Positive/,
		/Also Both\s*#2\s*Positive\s*#1\s*Positive/
	]);
	expect(await names(page)).toEqual(['Also Both', 'Only Robin', 'Both Know It']);
	await expectPhoneFriendly(page);
	await shot(page, '14-compare');
});

test('an admin adds a topic with its own field and labels, then archives it', async ({
	page,
	app,
	user
}) => {
	await page.goto('/');
	await page.getByRole('link', { name: 'Admin' }).click();
	await page.getByRole('link', { name: 'Topics' }).click();
	await page.getByText('Add a topic').click();
	const added = page.getByTestId('new-topic');
	await added.getByLabel('Name', { exact: true }).fill('Books');
	await added.getByLabel('Icon').fill('📚');
	await added.getByLabel('Ranked list is called').fill('Read');
	await added.getByLabel('Want list is called').fill('Want to read');
	await added.getByLabel('Field 1 name').fill('Author');
	await expectPhoneFriendly(page);
	await shot(page, '15-admin-topics');
	await added.getByRole('button', { name: 'Add topic' }).click();
	await expect(page.getByRole('status')).toContainText('Books');

	await page.goto('/');
	await page.getByRole('link', { name: /Books/ }).click();
	await expect(page.getByRole('link', { name: 'Read', exact: true })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Want to read' })).toBeVisible();
	await page.getByRole('link', { name: 'Add', exact: true }).click();
	await page.getByLabel('Name').fill('Dune');
	await page.getByLabel('Author').fill('Herbert');
	await page.getByRole('button', { name: 'Rank it' }).click();
	await feel(page, 'Liked it');
	await expect(page.getByTestId('placed')).toContainText('#1 of 1');

	await page.goto('/admin/topics');
	await page.getByText('Edit Books').click();
	await page.getByRole('button', { name: 'Archive Books' }).click();
	await expect(page.getByRole('button', { name: 'Restore Books' })).toBeVisible();
	expect(await app.db.select().from(rankings)).toHaveLength(1);
	expect(user.isAdmin).toBe(true);
});

test('an archived topic leaves home but its lists open by link, read-only', async ({
	page,
	app,
	user
}) => {
	const item = await seedItem(app.db, user, 'Gone Diner');
	await seedRank(app.db, user, item);
	const topic = await topicBySlug(app.db, 'restaurants');
	await setTopicArchived(app.db, topic.id, true);

	await page.goto('/');
	await expect(page.getByRole('link', { name: /Movies/ })).toBeVisible();
	await expect(page.getByRole('link', { name: /Restaurants/ })).toHaveCount(0);

	await page.goto('/t/restaurants');
	expect(await names(page)).toEqual(['Gone Diner']);
	await expect(page.getByText('This topic is archived')).toBeVisible();
	await expect(page.getByRole('link', { name: 'Add', exact: true })).toHaveCount(0);
	await shot(page, '16-archived');

	await page.getByRole('link', { name: /Gone Diner/ }).click();
	await expect(question(page, 'Gone Diner')).toBeVisible();
	await expect(page.locator('main form')).toHaveCount(0);
	await expect(page.getByRole('link', { name: 'Re-rank' })).toHaveCount(0);

	for (const path of ['/t/restaurants/add', `/t/restaurants/rank/${item.id}`]) {
		await page.goto(path);
		await expect(page).toHaveURL(/\/t\/restaurants$/);
	}
});

test('a member sees no admin links', async ({ page, app, context }) => {
	await signInAs(context, app, await person(app.db, 'sam', 'Sam'));
	for (const path of ['/', '/account', '/t/restaurants']) {
		await page.goto(path);
		await expect(page.getByRole('link', { name: 'Account' })).toBeVisible();
		await expect(page.getByRole('link', { name: /Admin/ })).toHaveCount(0);
	}
	const response = await page.goto('/admin/topics');
	expect(response?.status()).toBe(403);
	await expect(page.getByRole('link', { name: 'Go home' })).toBeVisible();
});

test('a name with markup shows as text', async ({ page, app, user }) => {
	const name = '<script>window.pwned = 1</script>';
	const item = await seedItem(app.db, user, name, { city: '<img src=x onerror=alert(1)>' });
	await seedRank(app.db, user, item);
	let dialogs = 0;
	page.on('dialog', (dialog) => {
		dialogs++;
		void dialog.dismiss();
	});

	for (const path of ['/t/restaurants', `/t/restaurants/item/${item.id}`]) {
		await page.goto(path);
		await expect(page.getByText(name).first()).toBeVisible();
	}

	expect(await page.evaluate(() => 'pwned' in window)).toBe(false);
	expect(dialogs).toBe(0);
});
