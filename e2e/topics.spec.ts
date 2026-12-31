/** Adding and changing a topic under Admin. */
import { eq } from 'drizzle-orm';
import type { Page } from '@playwright/test';
import { topics } from '#lib/server/db/schema.ts';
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
