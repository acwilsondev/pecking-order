/** The "You sure?" arena: a ranked list put head to head with itself. */
import { eq, sql } from 'drizzle-orm';
import type { Page } from '@playwright/test';
import { items, matchups, rankings, topics } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/index.ts';
import type { User } from '#lib/server/db/schema.ts';
import { removeRanking } from '#lib/server/rankings.ts';
import { deleteItem } from '#lib/server/items.ts';
import { expect, expectPhoneFriendly, shot, test } from './support/app';
import { seedItem, seedRank, topicBySlug } from './support/seed';

/** Ranks them best first, each longer ago than the one above, so the bottom pair is asked first. */
async function ranked(db: Db, user: User, names: string[], slug = 'restaurants') {
	const made = [];
	for (const [i, name] of names.entries()) {
		const item = await seedItem(db, user, name, {}, slug);
		await seedRank(db, user, item);
		await db
			.update(rankings)
			.set({ rankedAt: new Date(Date.UTC(2025, 0, 30 - i)) })
			.where(eq(rankings.itemId, item.id));
		made.push(item);
	}
	return made;
}

const asking = (page: Page) => page.getByRole('heading', { name: 'Which do you prefer?' });
const sure = (page: Page) => page.getByRole('heading', { name: 'You’re sure!' });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const higher = (page: Page) => page.getByTestId('higher');
const lower = (page: Page) => page.getByTestId('lower');

// The arena takes a neighbour from a little further off one time in five; not in these tests.
test.beforeEach(({ page }) => page.addInitScript(() => void (Math.random = () => 0.99)));

/** The pair on screen, higher first, once it can be answered. */
async function pair(page: Page): Promise<string> {
	await expect(higher(page)).toBeEnabled();
	const name = (side: 'higher' | 'lower') => page.getByTestId(side).locator('strong').innerText();
	return `${await name('higher')}${await name('lower')}`;
}

/** Presses a control of the matchup and waits for what comes next. */
async function press(page: Page, control: ReturnType<typeof button>) {
	const turn = await page.getByTestId('arena').getAttribute('data-turn');
	await control.click();
	await expect(page.getByTestId('arena')).not.toHaveAttribute('data-turn', turn!);
}

async function order(db: Db, user: User, slug = 'restaurants'): Promise<string> {
	const topic = await topicBySlug(db, slug);
	const rows = await db
		.select({ name: items.name, bucket: rankings.bucket, position: rankings.position })
		.from(rankings)
		.innerJoin(items, eq(items.id, rankings.itemId))
		.where(eq(rankings.topicId, topic.id))
		.orderBy(rankings.bucket, rankings.position);
	return rows.map((r) => r.name).join('');
}

const answers = async (db: Db) => (await db.select().from(matchups).where(isArena)).length;
const isArena = sql`${matchups.arena} is not null`;

test('is offered only for an open topic with two items in a group', async ({ page, app, user }) => {
	const offer = page.getByRole('link', { name: 'You sure?' });
	await seedRank(app.db, user, await seedItem(app.db, user, 'A', { city: 'Springfield' }));
	await seedRank(app.db, user, await seedItem(app.db, user, 'B'), 'fine');
	await page.goto('/t/restaurants');
	await expect(page.getByTestId('ranked')).toBeVisible();
	await expect(offer).toHaveCount(0);
	await page.goto('/t/restaurants/arena');
	await expect(page).toHaveURL(/\/t\/restaurants$/);

	await seedRank(app.db, user, await seedItem(app.db, user, 'C', { city: 'Shelbyville' }));
	// Whatever is filtered or sorted, the arena covers the whole topic.
	await page.goto('/t/restaurants?f.city=Springfield&sort=oldest');
	await expectPhoneFriendly(page);
	await shot(page, '50-offer');
	await offer.click();
	await expect(asking(page)).toBeVisible();
	expect(await pair(page)).toBe('AC');

	await app.db.update(topics).set({ archived: true }).where(eq(topics.slug, 'restaurants'));
	await page.goto('/t/restaurants');
	await expect(page.getByTestId('ranked')).toBeVisible();
	await expect(offer).toHaveCount(0);
	await page.goto('/t/restaurants/arena');
	await expect(page).toHaveURL(/\/t\/restaurants$/);
});

test('answers move the list, can be taken back, and are summed up', async ({ page, app, user }) => {
	const source = 'tmdb';
	await app.db.update(topics).set({ source }).where(eq(topics.slug, 'movies'));
	const made = await ranked(app.db, user, ['Alien', 'Brazil', 'Clue', 'Dune', 'Arrival'], 'movies');
	for (const item of made) {
		await app.db
			.update(items)
			.set({ posterPath: `/${item.name}.jpg`, fields: { year: 1990 } })
			.where(eq(items.id, item.id));
	}
	await page.goto('/t/movies');
	await page.getByRole('link', { name: 'You sure?' }).click();

	expect(await pair(page)).toBe('DuneArrival');
	await expect(higher(page)).toContainText('#4');
	await expect(lower(page)).toContainText('#5');
	await expect(lower(page)).toContainText('1990');
	await expect(lower(page).locator('img')).toHaveAttribute('src', /Arrival\.jpg$/);
	await expect(button(page, 'Undo')).toBeDisabled();
	await expectPhoneFriendly(page);
	await shot(page, 'matchup');

	await press(page, lower(page));
	await expect(page.getByRole('status')).toHaveText('Arrival moved from #5 to #4');
	expect(await order(app.db, user, 'movies')).toBe('AlienBrazilClueArrivalDune');
	await pair(page);
	await expectPhoneFriendly(page);
	await shot(page, 'moved');

	// The one above winning, and a tie, move nothing.
	await press(page, higher(page));
	await expect(page.getByRole('status')).toBeEmpty();
	await press(page, button(page, 'Too close to call'));
	expect(await order(app.db, user, 'movies')).toBe('AlienBrazilClueArrivalDune');
	expect(await answers(app.db)).toBe(3);

	// Undo puts that question back.
	const next = await pair(page);
	await press(page, button(page, 'Undo'));
	expect(await answers(app.db)).toBe(2);
	expect(await pair(page)).not.toBe(next);

	// A skip changes nothing.
	const before = await app.db.select().from(rankings).orderBy(rankings.id);
	const skipped = await pair(page);
	await press(page, button(page, 'Skip'));
	expect(await pair(page)).not.toBe(skipped);
	expect(await app.db.select().from(rankings).orderBy(rankings.id)).toEqual(before);

	await button(page, 'Stop').click();
	const summary = page.getByTestId('summary');
	await expect(summary).toContainText('2 matchups answered');
	await expect(summary.getByRole('listitem')).toHaveText([
		'Arrival moved from #5 to #4',
		'Dune moved from #4 to #5'
	]);
	await expectPhoneFriendly(page);
	await shot(page, 'summary');
	await page.getByRole('link', { name: 'Back to Movies' }).click();
	await expect(page.getByTestId('ranked').getByTestId('name')).toHaveText([
		'Alien',
		'Brazil',
		'Clue',
		'Arrival',
		'Dune'
	]);
});

test('says you are sure after every neighbour, and goes on if asked', async ({
	page,
	app,
	user
}) => {
	await ranked(app.db, user, ['A', 'B', 'C']);
	await page.goto('/t/restaurants/arena');

	expect(await pair(page)).toBe('BC');
	await press(page, higher(page));
	expect(await pair(page)).toBe('AB');
	await press(page, button(page, 'Skip'));
	await expect(sure(page)).toBeVisible();
	await expect(page.getByTestId('summary')).toContainText('1 matchup answered');
	await expect(page.getByTestId('summary')).toContainText('Nothing moved.');
	await expectPhoneFriendly(page);
	await shot(page, 'sure');

	await press(page, button(page, 'Keep going'));
	expect(await pair(page)).toBe('AC');
	await press(page, button(page, 'Skip'));
	await expect(sure(page)).toBeVisible();
	// Nothing is left to ask, but the last answer can still be taken back.
	await expect(button(page, 'Keep going')).toHaveCount(0);
	await press(page, button(page, 'Undo'));
	await expect(asking(page)).toBeVisible();
	expect(await answers(app.db)).toBe(0);
});

test('a double tap counts once, and a reload keeps what was answered', async ({
	page,
	app,
	user
}) => {
	await ranked(app.db, user, ['A', 'B', 'C', 'D']);
	await page.goto('/t/restaurants/arena');
	expect(await pair(page)).toBe('CD');

	const box = (await lower(page).boundingBox())!;
	const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
	await page.touchscreen.tap(x, y);
	await page.waitForTimeout(150);
	// By now the next pair is under the finger.
	await page.touchscreen.tap(x, y);
	await pair(page);
	await page.waitForTimeout(300);

	expect(await answers(app.db)).toBe(1);
	expect(await order(app.db, user)).toBe('ABDC');

	await page.reload();
	await expect(asking(page)).toBeVisible();
	await expect(button(page, 'Undo')).toBeDisabled();
	expect(await order(app.db, user)).toBe('ABDC');
});

test('an answer whose reply is lost is sent again and counted once', async ({
	page,
	app,
	user
}) => {
	await ranked(app.db, user, ['A', 'B', 'C']);
	await page.goto('/t/restaurants/arena');
	await pair(page);
	await page.route('**/arena?/answer', async (route) => {
		await route.fetch();
		await route.abort();
	});
	await lower(page).click();
	await expect(page.getByRole('alert')).toContainText("couldn't be reached");
	await page.unroute('**/arena?/answer');

	await press(page, button(page, 'Try again'));

	await expect(page.getByRole('status')).toHaveText('C moved from #3 to #2');
	expect(await answers(app.db)).toBe(1);
	expect(await order(app.db, user)).toBe('ACB');
});

test('a list changed elsewhere brings a fresh pair and writes nothing', async ({
	page,
	app,
	user
}) => {
	const [a, b, c] = await ranked(app.db, user, ['A', 'B', 'C']);
	await page.goto('/t/restaurants/arena');
	expect(await pair(page)).toBe('BC');
	// Elsewhere, B drops below C.
	await removeRanking(app.db, user.id, b!.id);
	await seedRank(app.db, user, b!);

	await press(page, lower(page));

	await expect(page.getByRole('status')).toContainText('Your list changed');
	expect(await answers(app.db)).toBe(0);
	expect(await order(app.db, user)).toBe('ACB');

	// And an item deleted while its pair is on screen.
	const shown = await pair(page);
	const gone = [a!, b!, c!].find((item) => item.name === shown[0])!;
	await deleteItem(app.db, user, gone.id);
	await press(page, higher(page));
	await expect(page.getByRole('status')).toContainText('Your list changed');
	expect(await answers(app.db)).toBe(0);
});

test('an undo is refused once the list has changed', async ({ page, app, user }) => {
	const [a] = await ranked(app.db, user, ['A', 'B', 'C']);
	await page.goto('/t/restaurants/arena');
	await pair(page);
	await press(page, lower(page));
	await removeRanking(app.db, user.id, a!.id);

	await pair(page);
	await button(page, 'Undo').click();

	await expect(page.getByRole('status')).toContainText('can’t be undone');
	await expect(button(page, 'Undo')).toBeDisabled();
	expect(await order(app.db, user)).toBe('CB');
	expect(await answers(app.db)).toBe(1);
});

test('the arena works by keyboard', async ({ page, app, user }) => {
	await ranked(app.db, user, ['A', 'B', 'C']);
	await page.goto('/t/restaurants');
	/** Tabs forward until the control has focus. */
	async function tabTo(target: ReturnType<typeof button>) {
		await expect(target).toBeEnabled();
		for (let i = 0; i < 40; i++) {
			await page.keyboard.press('Tab');
			if (await target.evaluate((element) => element === document.activeElement)) return;
		}
		throw new Error('Could not reach it with Tab');
	}
	await tabTo(page.getByRole('link', { name: 'You sure?' }));
	await page.keyboard.press('Enter');
	await expect(asking(page)).toBeFocused();
	await tabTo(lower(page));
	await page.keyboard.press('Enter');
	await expect(page.getByRole('status')).toContainText('C moved from #3 to #2');
	await expect(asking(page)).toBeFocused();
	for (const name of ['Too close to call', 'Skip', 'Undo', 'Stop']) {
		await tabTo(button(page, name));
		if (name === 'Undo' || name === 'Stop') await page.keyboard.press('Enter');
	}
	await expect(page.getByTestId('summary')).toBeVisible();
	await tabTo(page.getByRole('link', { name: 'Back to Restaurants' }));
});

test('a changed list with nothing left to ask promises no other pair', async ({
	page,
	app,
	user
}) => {
	const [, b] = await ranked(app.db, user, ['A', 'B']);
	await page.goto('/t/restaurants/arena');
	await pair(page);
	await removeRanking(app.db, user.id, b!.id);

	await press(page, higher(page));

	await expect(sure(page)).toBeVisible();
	await expect(page.getByRole('status')).toHaveText('Your list changed.');
});
