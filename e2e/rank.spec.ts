import { eq } from 'drizzle-orm';
import { createUser } from '#lib/server/auth/users.ts';
import { items, matchups, rankings, topics, wants } from '#lib/server/db/schema.ts';
import { createItem } from '#lib/server/items.ts';
import { expect, expectPhoneFriendly, PASSWORD, shot, test } from './support/app';
import { seedItem, seedRank } from './support/seed';
import {
	addItem,
	answerAll,
	feel,
	matchup,
	opponentName,
	question,
	rankedRows,
	rankItem
} from './support/flow';

const order = ['Thai Garden', "Joe's Pizza", 'Corner Diner', 'Noodle Bar', 'Taco Stand'];

test('rank five restaurants and see their order and scores', async ({ page, user }) => {
	expect(user.isAdmin).toBe(true);
	await page.goto('/');
	await expectPhoneFriendly(page);
	await shot(page, '01-home');
	await page.getByRole('link', { name: 'Restaurants' }).click();
	await expect(page.getByText('Nothing ranked yet')).toBeVisible();
	await expectPhoneFriendly(page);
	await shot(page, '02-list-empty');
	await page.getByRole('link', { name: 'Add', exact: true }).click();
	await page.getByLabel('Name').fill(order[1]!);
	await page.getByLabel('City').fill('Springfield');
	await page.getByLabel('Cuisine').fill('Pizza');
	await expectPhoneFriendly(page);
	await shot(page, '03-add');
	await page.getByRole('button', { name: 'Rank it' }).click();
	await expect(question(page, 'How was it?')).toBeVisible();
	await expectPhoneFriendly(page);
	await shot(page, '04-feeling');
	await feel(page, 'Liked it');
	await expect(page.getByTestId('placed')).toContainText('#1 of 1');
	await expect(page.getByText('Scores show once you have ranked 5')).toBeVisible();

	for (const name of ['Corner Diner', 'Thai Garden', 'Taco Stand']) {
		await rankItem(page, name, order, 'Liked it', { Cuisine: 'Food' });
	}
	await page.goto('/t/restaurants');
	expect(await rankedRows(page)).toEqual(
		['Thai Garden', "Joe's Pizza", 'Corner Diner', 'Taco Stand'].map((name) => [name, ''])
	);

	await addItem(page, 'Noodle Bar');
	await feel(page, 'Liked it');
	await expect(matchup(page)).toBeVisible();
	await expectPhoneFriendly(page);
	await shot(page, '05-matchup');
	await answerAll(page, 'Noodle Bar', order);
	await expect(page.getByTestId('placed')).toContainText('#4 of 5');
	await expect(page.getByTestId('placed')).toContainText('7.5');
	await expectPhoneFriendly(page);
	await shot(page, '06-result');

	await page.getByLabel('Note').fill('Order the noodles.');
	await page.getByLabel('Date').fill('2026-03-14');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByRole('status')).toContainText('Saved');

	await page.getByRole('link', { name: 'Back to Restaurants' }).click();
	expect(await rankedRows(page)).toEqual([
		['Thai Garden', '10.0'],
		["Joe's Pizza", '9.2'],
		['Corner Diner', '8.4'],
		['Noodle Bar', '7.5'],
		['Taco Stand', '6.7']
	]);
	await expect(page.getByTestId('ranked')).toContainText('Order the noodles.');
	await expectPhoneFriendly(page);
	await shot(page, '07-list');
});

test('offers an item somebody already added, or adds a new one', async ({ page, app, user }) => {
	const other = await createUser(app.db, { username: 'robin', password: PASSWORD });
	const [topic] = await app.db.select().from(topics).where(eq(topics.slug, 'restaurants'));
	await createItem(app.db, other.id, {
		topicId: topic!.id,
		name: 'Thai Garden',
		fields: { city: 'Springfield' },
		confirmedNew: true
	});

	await addItem(page, '  thai   GARDEN ');
	await expect(question(page, 'Is it this one?')).toBeVisible();
	await expectPhoneFriendly(page);
	await shot(page, '08-is-it-this-one');
	await page.getByRole('button', { name: 'Yes, Thai Garden' }).click();
	await feel(page, 'It was fine');
	await expect(page.getByTestId('placed')).toContainText('#1 of 1');
	expect(await app.db.select().from(items)).toHaveLength(1);
	expect((await app.db.select().from(rankings))[0]?.userId).toBe(user.id);

	await addItem(page, 'thai garden');
	await page.getByRole('button', { name: 'No, add a new one' }).click();
	await expect(question(page, 'How was it?')).toBeVisible();
	expect(await app.db.select().from(items)).toHaveLength(2);
});

test('saves for later from the first step', async ({ page, app, user }) => {
	await page.goto('/t/restaurants/add');
	await page.getByLabel('Name').fill('Someday Diner');
	await page.getByRole('button', { name: 'Want to try' }).click();

	await expect(page).toHaveURL(/\/t\/restaurants\?tab=want/);
	expect((await app.db.select().from(wants))[0]?.userId).toBe(user.id);
	expect(await app.db.select().from(rankings)).toEqual([]);
});

test('undo steps back one matchup, and from the first to the feeling', async ({ page, user }) => {
	expect(user).toBeTruthy();
	const names = ['A', 'B', 'C', 'D'];
	for (const name of names.slice(0, 3)) await rankItem(page, name, names);
	await addItem(page, 'D');
	await feel(page, 'Liked it');
	const first = await opponentName(page);
	await page.getByTestId('opponent').click();
	const second = await opponentName(page);
	expect(second).not.toBe(first);

	await page.getByRole('button', { name: 'Undo' }).click();
	expect(await opponentName(page)).toBe(first);
	await page.getByRole('button', { name: 'Undo' }).click();
	await expect(question(page, 'How was it?')).toBeVisible();
});

test('leaving mid-matchup saves nothing', async ({ page, app, user }) => {
	expect(user).toBeTruthy();
	await rankItem(page, 'A', ['A', 'B', 'C']);
	await rankItem(page, 'B', ['A', 'B', 'C']);
	await addItem(page, 'C');
	await feel(page, 'Liked it');
	await page.getByTestId('new-item').click();
	await expect(matchup(page)).toBeVisible();

	await page.getByRole('link', { name: 'Pecking Order' }).click();
	await page.goto('/t/restaurants');

	expect((await rankedRows(page)).map((row) => row[0])).toEqual(['A', 'B']);
	expect(await app.db.select().from(matchups)).toHaveLength(1);
});

test('a list changed on another device has to be started again', async ({ page, app, user }) => {
	const first = await seedItem(app.db, user, 'A');
	await seedRank(app.db, user, first);
	await seedRank(app.db, user, await seedItem(app.db, user, 'B'));
	await addItem(page, 'C');
	await feel(page, 'Liked it');
	await expect(matchup(page)).toBeVisible();

	// Elsewhere, A drops below B. The list is as long as before, so only the opponent is wrong.
	await seedRank(app.db, user, first);

	const result = page.getByTestId('placed');
	const stale = page.getByRole('alert');
	while (await matchup(page).isVisible()) await page.getByTestId('opponent').click();

	await expect(stale).toHaveText('Your list changed. Start this one again.');
	await expect(result).toHaveCount(0);
	await expect(question(page, 'How was it?')).toBeVisible();
	await shot(page, '09-list-changed');
	expect(await app.db.select().from(rankings)).toHaveLength(2);

	// Starting again works against the new list.
	await feel(page, 'Liked it');
	await answerAll(page, 'C', ['B', 'A', 'C']);
	await expect(result).toContainText('#3 of 3');
});

test('the whole flow works by keyboard', async ({ page, user }) => {
	expect(user).toBeTruthy();
	/** Tabs forward until the control with this name has focus. */
	async function tabTo(role: 'link' | 'button' | 'textbox', name: string | RegExp) {
		const target = page.getByRole(role, { name, exact: typeof name === 'string' });
		await expect(target).toBeVisible();
		for (let i = 0; i < 40; i++) {
			await page.keyboard.press('Tab');
			if (await target.evaluate((element) => element === document.activeElement)) return;
		}
		throw new Error(`Could not reach ${name} with Tab`);
	}

	for (const name of ['First', 'Second']) {
		await page.goto('/');
		await tabTo('link', /Restaurants/);
		await page.keyboard.press('Enter');
		await tabTo('link', 'Add');
		await page.keyboard.press('Enter');
		await tabTo('textbox', 'Name');
		await page.keyboard.type(name);
		// The first Enter is quicker than the suggestions, so it only moves on; the next adds.
		await page.keyboard.press('Enter');
		await expect(page.getByLabel('City')).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(question(page, 'How was it?')).toBeVisible();
		await tabTo('button', 'Liked it');
		await page.keyboard.press('Enter');
		if (name === 'Second') {
			await expect(matchup(page)).toBeVisible();
			await tabTo('button', /^Second/);
			await page.keyboard.press('Enter');
		}
		await expect(page.getByTestId('placed')).toContainText('#1 of');
	}
	await tabTo('link', 'Back to Restaurants');
	await page.keyboard.press('Enter');
	await expect(page.getByTestId('ranked')).toBeVisible();
	expect((await rankedRows(page)).map((row) => row[0])).toEqual(['Second', 'First']);
});
