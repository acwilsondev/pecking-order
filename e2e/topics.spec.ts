/** Adding and changing a topic under Admin. */
import { eq } from 'drizzle-orm';
import type { Page } from '@playwright/test';
import { items, topics } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/index.ts';
import { connections } from '#lib/server/db/schema.ts';
import { useTmdb } from '#lib/server/topics.ts';
import { seedItem } from './support/seed';
import { expect, expectPhoneFriendly, shot, test } from './support/app';

async function newTopic(page: Page) {
	await page.goto('/admin/topics');
	await page.getByText('Add a topic').click();
	return page.getByTestId('new-topic');
}

test('an empty form shows an example, which is never saved', async ({ page, app, user }) => {
	expect(user.isAdmin).toBe(true);
	const added = await newTopic(page);
	const name = added.getByLabel('Name', { exact: true });
	await expect(name).toHaveAttribute('placeholder', 'Movies');
	await expect(added.getByLabel('Icon')).toHaveAttribute('placeholder', '🎬');
	await expect(added.getByLabel('Field 1 name')).toHaveAttribute('placeholder', 'Release year');
	await expect(added.getByLabel('Field 2 name')).not.toHaveAttribute('placeholder', /./);
	await expect(name).toHaveValue('');
	await shot(page, 'topic-new');

	// Name left empty is still refused, by the browser and by the server.
	await added.getByRole('button', { name: 'Add topic' }).click();
	expect(await name.evaluate((input: HTMLInputElement) => input.validity.valueMissing)).toBe(true);
	await added.locator('form').evaluate((form: HTMLFormElement) => (form.noValidate = true));
	await added.getByRole('button', { name: 'Add topic' }).click();
	await expect(page.getByRole('alert')).toContainText('can’t be blank'.replace('’', "'"));
	expect(await app.db.select().from(topics).where(eq(topics.name, 'Movies'))).toHaveLength(1);

	// Saved with the other boxes filled in, no example comes with them.
	await page.goto('/admin/topics');
	await page.getByText('Add a topic').click();
	await name.fill('Books');
	await added.getByLabel('Icon').fill('📚');
	await added.getByLabel('Ranked list is called').fill('Read');
	await added.getByLabel('Want list is called').fill('Want to read');
	await added.getByRole('button', { name: 'Add topic' }).click();
	await expect(page.getByRole('status')).toContainText('Books');
	const [books] = await app.db.select().from(topics).where(eq(topics.name, 'Books'));
	expect(books!.fields).toEqual([]);
});

test('editing a topic shows its own values and no example field', async ({ page, user }) => {
	expect(user.isAdmin).toBe(true);
	await page.goto('/admin/topics');
	await page.getByText('Edit Restaurants').click();
	const form = page.getByRole('listitem').filter({ hasText: 'Edit Restaurants' });
	await expect(form.getByLabel('Name', { exact: true })).toHaveValue('Restaurants');
	await expect(form.getByLabel('Field 1 name')).toHaveValue('City');
	await expect(form.getByLabel('Field 3 name')).not.toHaveAttribute('placeholder', /./);
});

async function editRestaurants(page: Page) {
	await page.goto('/admin/topics');
	await page.getByText('Edit Restaurants').click();
	return page.getByRole('listitem').filter({ hasText: 'Edit Restaurants' });
}

const fieldsOf = async (db: Db) =>
	(await db.select().from(topics).where(eq(topics.slug, 'restaurants')))[0]!.fields.map(
		(field) => field.label
	);

/** Restaurants as it is after somebody has turned TMDB on for it. */
async function withTmdb(db: Db) {
	await db.insert(connections).values({ provider: 'tmdb', apiKey: 'test-key', status: 'ok' });
	const [topic] = await db.select().from(topics).where(eq(topics.slug, 'restaurants'));
	await useTmdb(db, topic!.id);
	expect(await fieldsOf(db)).toEqual(['City', 'Cuisine', 'Release year', 'Director']);
}

test('every field has a Remove button, which takes effect on Save', async ({ page, app, user }) => {
	const item = await seedItem(app.db, user, 'Thai Garden', { city: 'Springfield' });
	const form = await editRestaurants(page);
	const remove = form.getByRole('checkbox', { name: 'Remove City' });
	await expect(form.getByRole('checkbox', { name: /^Remove / })).toHaveCount(2);

	// By keyboard, and it can be taken back before Save.
	await remove.focus();
	await page.keyboard.press('Space');
	await expect(remove).toBeChecked();
	await page.keyboard.press('Space');
	await expect(remove).not.toBeChecked();
	await page.keyboard.press('Space');
	expect(await fieldsOf(app.db)).toEqual(['City', 'Cuisine']);
	await expectPhoneFriendly(page);
	await shot(page, 'topic-remove');

	await form.getByRole('button', { name: 'Save Restaurants' }).click();
	await expect(page.getByRole('status')).toHaveText('Saved Restaurants.');
	expect(await fieldsOf(app.db)).toEqual(['Cuisine']);
	// The field that moved up is not marked in its turn, and saving again keeps it.
	await expect(form.getByRole('checkbox', { name: 'Remove Cuisine' })).not.toBeChecked();
	await form.getByRole('button', { name: 'Save Restaurants' }).click();
	await expect(page.getByRole('status')).toHaveText('Saved Restaurants.');
	expect(await fieldsOf(app.db)).toEqual(['Cuisine']);
	// The value stays stored.
	const [kept] = await app.db.select().from(items).where(eq(items.id, item.id));
	expect(kept!.fields).toEqual({ city: 'Springfield' });
});

test('with TMDB on, its fields are kept and the refusal says what to do', async ({
	page,
	app,
	user
}) => {
	expect(user.isAdmin).toBe(true);
	await withTmdb(app.db);
	const form = await editRestaurants(page);

	await form.getByRole('checkbox', { name: 'Remove Release year' }).check();
	await form.getByRole('button', { name: 'Save Restaurants' }).click();

	await expect(page.getByRole('alert')).toHaveText(
		'Set the source to None first, then remove Release year.'
	);
	expect(await fieldsOf(app.db)).toHaveLength(4);
});

test('turns the source off and removes its fields in one save, without a script', async ({
	page,
	app,
	user,
	browser
}) => {
	expect(user.isAdmin).toBe(true);
	await withTmdb(app.db);
	const context = await browser.newContext({
		javaScriptEnabled: false,
		viewport: { width: 390, height: 844 },
		storageState: await page.context().storageState()
	});
	const plain = await context.newPage();
	await plain.goto(`${app.url}/admin/topics`);
	await plain.getByText('Edit Restaurants').click();
	const form = plain.getByRole('listitem').filter({ hasText: 'Edit Restaurants' });

	await form.getByLabel('Source').selectOption('');
	await form.getByRole('checkbox', { name: 'Remove Release year' }).check();
	await form.getByRole('checkbox', { name: 'Remove Director' }).check();
	await form.getByRole('button', { name: 'Save Restaurants' }).click();

	await expect(plain.getByRole('status')).toHaveText('Saved Restaurants.');
	expect(await fieldsOf(app.db)).toEqual(['City', 'Cuisine']);
	await context.close();
});

test('removes a field with the source off', async ({ page, app, user }) => {
	expect(user.isAdmin).toBe(true);
	await withTmdb(app.db);
	const form = await editRestaurants(page);
	await form.getByLabel('Source').selectOption('');
	await form.getByRole('button', { name: 'Save Restaurants' }).click();
	await expect(page.getByRole('status')).toHaveText('Saved Restaurants.');
	// Never removed by themselves.
	expect(await fieldsOf(app.db)).toHaveLength(4);

	await form.getByRole('checkbox', { name: 'Remove Director' }).check();
	await form.getByRole('button', { name: 'Save Restaurants' }).click();
	await expect(form.getByRole('checkbox', { name: 'Remove Director' })).toHaveCount(0);
	expect(await fieldsOf(app.db)).toEqual(['City', 'Cuisine', 'Release year']);
});
