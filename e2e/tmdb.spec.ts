import { eq } from 'drizzle-orm';
import { topics } from '#lib/server/db/schema.ts';
import { FAKE_KEY } from '../tests/support/tmdb';
import { expect, expectPhoneFriendly, shot, test } from './support/app';
import { seedItem } from './support/seed';

test('set up TMDB under Admin and turn it on for a topic', async ({ page, user }) => {
	expect(user.isAdmin).toBe(true);
	await page.goto('/admin/topics');
	await page.getByText('Edit Movies').click();
	const movies = page.getByRole('listitem').filter({ hasText: 'Edit Movies' });
	await expect(movies.getByRole('option', { name: 'TMDB' })).toBeDisabled();
	await movies.getByRole('link', { name: 'Set it up under Connections' }).click();

	await expect(page.getByRole('heading', { name: 'Connections' })).toBeVisible();
	await expectPhoneFriendly(page);
	await shot(page, '12-connections-empty');
	await page.getByLabel('API key').fill('wrong-key-wrong-key-wrong-key');
	await page.getByRole('button', { name: 'Check and save' }).click();
	await expect(page.getByRole('alert')).toContainText('refused');

	await page.getByLabel('API key').fill(FAKE_KEY);
	await page.getByRole('button', { name: 'Check and save' }).click();
	await expect(page.getByTestId('tmdb-status')).toHaveText('Connected, key ending in 4f2a');
	await expect(page.getByLabel('New API key')).toHaveValue('');
	await page.reload();
	expect(await page.content()).not.toContain(FAKE_KEY);
	await page.getByText('Remove the key').click();
	await expectPhoneFriendly(page);
	await shot(page, '13-connections');

	await page.goto('/admin/topics');
	await page.getByText('Edit Movies').click();
	await movies.getByLabel('Source').selectOption('tmdb');
	await movies.getByRole('button', { name: 'Save Movies' }).click();
	await expect(page.getByRole('status')).toContainText('Saved Movies');
	await expect(movies.getByRole('textbox', { name: 'Field 2 name' })).toHaveValue('Director');
	await expectPhoneFriendly(page);
	await shot(page, '14-topic-source');

	await page.goto('/admin/connections');
	await page.getByText('Remove the key').click();
	await page.getByRole('button', { name: 'Yes, remove it' }).click();
	await expect(page.getByRole('status')).toContainText('Removed');
	await expect(page.getByTestId('tmdb-status')).toHaveCount(0);
});

test('saving a key offers to turn TMDB on', async ({ page, user }) => {
	expect(user.isAdmin).toBe(true);
	await page.goto('/admin/connections');
	await page.getByLabel('API key').fill(FAKE_KEY);
	await page.getByRole('button', { name: 'Check and save' }).click();

	await expect(page.getByText('No topic uses TMDB yet')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Turn on for Restaurants' })).toBeVisible();
	await expectPhoneFriendly(page);
	await shot(page, '42-connections-offer');

	await page.getByRole('button', { name: 'Turn on for Movies' }).click();

	await expect(page.getByRole('status')).toContainText('Movies now searches TMDB.');
	await expect(page.getByRole('button', { name: 'Turn on for Movies' })).toHaveCount(0);
	await expect(page.getByText('No topic uses TMDB yet')).toHaveCount(0);
	await page.goto('/t/movies/add');
	await page.getByLabel('Name').pressSequentially('sand');
	await expect(page.getByRole('heading', { name: 'From TMDB' })).toBeVisible();
});

test('a wrong tap under Connections can be taken back', async ({ page, app, user }) => {
	expect(user.isAdmin).toBe(true);
	await page.goto('/admin/connections');
	await page.getByLabel('API key').fill(FAKE_KEY);
	await page.getByRole('button', { name: 'Check and save' }).click();
	const before = await app.db.select().from(topics).where(eq(topics.slug, 'restaurants'));

	await page.getByRole('button', { name: 'Turn on for Restaurants' }).click();
	const undo = page.getByRole('button', { name: 'Undo: turn TMDB off for Restaurants' });
	await expect(undo).toBeVisible();
	await expectPhoneFriendly(page);
	await shot(page, '51-connections-undo');
	await undo.click();

	await expect(page.getByRole('status')).toHaveText('TMDB is off for Restaurants again.');
	await expect(page.getByRole('button', { name: 'Turn on for Restaurants' })).toBeVisible();
	await expect(undo).toHaveCount(0);
	expect(await app.db.select().from(topics).where(eq(topics.slug, 'restaurants'))).toEqual(before);

	// Something typed since in a field it added: refused, with the way to Topics.
	await page.getByRole('button', { name: 'Turn on for Restaurants' }).click();
	await expect(undo).toBeVisible();
	await seedItem(app.db, user, 'Old Mill', { director: 'Somebody' });
	await undo.click();

	await expect(page.getByRole('alert')).toContainText('typed or linked in Restaurants since');
	await expectPhoneFriendly(page);
	await shot(page, '52-connections-undo-refused');
	await page.getByRole('link', { name: 'Go to Topics' }).click();
	await expect(page).toHaveURL(/\/admin\/topics$/);
});
