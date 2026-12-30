import { eq } from 'drizzle-orm';
import { items, rankings } from '#lib/server/db/schema.ts';
import { saveTopic, setTopicArchived } from '#lib/server/topics.ts';
import { expect, expectPhoneFriendly, shot, test } from './support/app';
import { addItem, feel, matchup, question } from './support/flow';
import { seedItem, seedRank, topicBySlug } from './support/seed';

const topic = (name: string, fields: { label: string; type: 'text' }[] = []) => ({
	name,
	icon: '⭐',
	doneLabel: 'Done',
	wantLabel: 'Want',
	fields
});

test('a topic named outside the Latin alphabet works all the way through', async ({
	page,
	app,
	user
}) => {
	expect(user.isAdmin).toBe(true);
	const films = await saveTopic(app.db, topic('映画'));
	const path = `/t/${encodeURIComponent(films.slug)}`;

	for (const name of ['First', 'Second']) {
		await page.goto(`${path}/add`);
		await page.getByLabel('Name').fill(name);
		await page.getByRole('button', { name: 'Rank it' }).click();
		await expect(question(page, 'How was it?')).toBeVisible();
	}
	await page.goto(`${path}/add`);
	await page.getByLabel('Name').fill('Later');
	await page.getByRole('button', { name: 'Want', exact: true }).click();
	await expect(page.getByTestId('wanted')).toContainText('Later');

	// Without the script, the redirect is a real Location header.
	const posted = await page.request.post(`${path}/add`, {
		headers: { origin: app.url, accept: 'text/html' },
		form: { name: 'Plain', intent: 'rank' },
		maxRedirects: 0
	});
	expect(posted.status()).toBe(303);
	expect(posted.headers().location).toContain(`${path}/rank/`);

	const [item] = await app.db.select().from(items).where(eq(items.name, 'First'));
	await page.goto(`${path}/item/${item!.id}`);
	await page.getByText('Delete item').click();
	await page.getByRole('button', { name: 'Yes, delete it' }).click();
	await expect(page.getByRole('heading', { name: /映画/ })).toBeVisible();

	await setTopicArchived(app.db, films.id, true);
	await page.goto(`${path}/add`);
	await expect(page.getByText('This topic is archived')).toBeVisible();
});

test('"Is it this one?" goes back to the name with what was typed', async ({ page, app, user }) => {
	await seedItem(app.db, user, 'Thai Garden');
	await addItem(page, 'thai garden', { City: 'Springfield' });
	await expect(question(page, 'Is it this one?')).toBeVisible();
	await expectPhoneFriendly(page);
	await shot(page, '08-is-it-this-one');

	await page.getByRole('button', { name: 'Change the name' }).click();

	await expect(page.getByLabel('Name')).toHaveValue('thai garden');
	await expect(page.getByLabel('City')).toHaveValue('Springfield');
	await page.getByLabel('Name').fill('Thai Gardens');
	await page.getByRole('button', { name: 'Rank it' }).click();
	await expect(question(page, 'How was it?')).toBeVisible();
	expect(await app.db.select().from(items)).toHaveLength(2);
});

test('a double tap on "No, add a new one" adds one item', async ({ page, app, user }) => {
	await seedItem(app.db, user, 'Twin');
	await addItem(page, 'Twin');
	const another = page.getByRole('button', { name: 'No, add a new one' });
	await expect(another).toBeVisible();

	// Hold the post back, as a slow connection would, so the second tap lands while it is out.
	let posts = 0;
	let release = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route('**/t/restaurants/add', async (route) => {
		if (route.request().method() !== 'POST') return route.continue();
		posts++;
		await held;
		await route.continue();
	});

	await another.dblclick();
	await expect(another).toBeDisabled();
	release();

	await expect(question(page, 'How was it?')).toBeVisible();
	expect(posts).toBe(1);
	expect(await app.db.select().from(items)).toHaveLength(2);
});

for (const [what, message, change] of [
	['deleted', 'No such item.', 'delete'],
	['archived', 'This topic is archived', 'archive']
] as const) {
	test(`says why a save was refused when the item is ${what} mid-matchup`, async ({
		page,
		app,
		user
	}) => {
		await seedRank(app.db, user, await seedItem(app.db, user, 'Old'));
		await addItem(page, 'New');
		await feel(page, 'Liked it');
		await expect(matchup(page)).toBeVisible();
		if (change === 'delete') await app.db.delete(items).where(eq(items.name, 'New'));
		else await setTopicArchived(app.db, (await topicBySlug(app.db, 'restaurants')).id, true);

		await page.getByTestId('new-item').click();

		await expect(page.getByRole('alert')).toContainText(message);
		await expect(page.getByRole('alert')).not.toContainText("couldn't be reached");
		await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
		await expect(page.getByRole('link', { name: 'Back to Restaurants' })).toBeVisible();
		await expectPhoneFriendly(page);
		await shot(page, `17-refused-${what}`);
	});
}

for (const [what, message] of [
	['the network fails', "The server couldn't be reached"],
	['the server fails', 'The server had a problem']
] as const) {
	test(`offers to try again when ${what}`, async ({ page, app, user }) => {
		await seedRank(app.db, user, await seedItem(app.db, user, 'Old'));
		await addItem(page, 'New');
		await feel(page, 'Liked it');
		await page.route('**/rank/**', (route) =>
			what === 'the network fails'
				? route.abort()
				: route.fulfill({ status: 502, contentType: 'text/html', body: '<h1>Bad gateway</h1>' })
		);
		await page.getByTestId('new-item').click();
		await expect(page.getByRole('alert')).toContainText(message);

		await page.unroute('**/rank/**');
		await page.getByRole('button', { name: 'Try again' }).click();

		await expect(page.getByTestId('placed')).toContainText('#1 of 2');
		expect(await app.db.select().from(rankings)).toHaveLength(2);
	});
}

test('a field called Constructor is blank until someone fills it in', async ({
	page,
	app,
	user
}) => {
	const racing = await saveTopic(
		app.db,
		topic('F1', [{ label: 'Constructor', type: 'text' as const }])
	);
	await page.goto(`/t/${racing.slug}/add`);
	await expect(page.getByLabel('Constructor')).toHaveValue('');
	await page.getByLabel('Name').fill('A Driver');
	await page.getByRole('button', { name: 'Want', exact: true }).click();
	await expect(page.getByTestId('wanted')).toContainText('A Driver');
	await expect(page.locator('main')).not.toContainText('function');

	const [item] = await app.db.select().from(items);
	expect(item!.createdBy).toBe(user.id);
	await page.goto(`/t/${racing.slug}/item/${item!.id}`);
	await page.getByText('Edit details').click();
	await expect(page.getByLabel('Constructor')).toHaveValue('');
	await expect(page.locator('main')).not.toContainText('function');
});
