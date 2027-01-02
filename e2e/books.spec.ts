import { eq } from 'drizzle-orm';
import { items } from '#lib/server/db/schema.ts';
import { expect, expectPhoneFriendly, shot, test } from './support/app';
import { seedItem, seedRank } from './support/seed';

test('turn Open Library on, add a book and rank it', async ({ page, app, user }) => {
	await page.goto('/admin/topics');
	expect(user.isAdmin).toBe(true);
	const { saveTopic } = await import('#lib/server/topics.ts');
	await saveTopic(app.db, {
		name: 'Books',
		icon: '📚',
		doneLabel: 'Read',
		wantLabel: 'To read',
		fields: []
	});
	await page.goto('/admin/connections');
	await expectPhoneFriendly(page);
	await shot(page, '60-connections');
	await page.getByRole('button', { name: 'Use Open Library for Books' }).click();
	await expect(page.getByRole('status')).toContainText('Books now searches Open Library');

	await page.goto('/t/books/add');
	await page.getByLabel('Name').pressSequentially('salt');
	const suggestions = page.getByRole('region', { name: 'Suggestions' });
	await expect(suggestions.getByRole('heading', { name: 'From Open Library' })).toBeVisible();
	await expect(suggestions.locator('img').first()).toHaveAttribute(
		'src',
		'https://covers.openlibrary.org/b/id/11-S.jpg?default=false'
	);
	await expectPhoneFriendly(page);
	await shot(page, '61-suggest-books');
	await suggestions.getByRole('button', { name: /Salt Orchard Ida Vale · 1965/ }).click();
	await page.getByRole('button', { name: 'Rank it' }).click();
	await page.getByRole('button', { name: 'Liked it' }).click();
	await expect(page.getByTestId('placed')).toBeVisible();

	const [book] = await app.db.select().from(items).where(eq(items.sourceId, 'OL1W'));
	await page.goto(`/t/books/item/${book!.id}`);
	await page.getByText('Edit details').click();
	await expect(page.getByLabel('Author')).toBeDisabled();
	await expectPhoneFriendly(page);
	await shot(page, '62-book');
	await page.getByText('Unlink from Open Library').click();
	await page.getByRole('button', { name: 'Yes, unlink it' }).click();
	await expect(page.getByRole('status')).toContainText('Unlinked from Open Library');
});

test('add by hand while Open Library is down, then link it', async ({
	page,
	app,
	user,
	library
}) => {
	const { saveTopic } = await import('#lib/server/topics.ts');
	await saveTopic(app.db, {
		name: 'Books',
		icon: '📚',
		doneLabel: 'Read',
		wantLabel: 'To read',
		fields: [],
		source: 'openlibrary'
	});
	library.mode = 'down';
	await page.goto('/t/books/add');
	await page.getByLabel('Name').pressSequentially('lantern');
	await expect(page.getByText('Open Library can’t be reached.', { exact: true })).toBeVisible();
	await page.getByRole('button', { name: /by hand/ }).click();
	await page.getByRole('button', { name: 'To read' }).click();
	await expect(page).toHaveURL(/tab=want/);

	library.mode = 'ok';
	const old = await seedItem(app.db, user, 'Orchard', {}, 'books');
	await seedRank(app.db, user, old);
	await page.goto(`/t/books/item/${old.id}`);
	await page.getByText('Find on Open Library').click();
	await page.getByRole('button', { name: 'Search' }).click();
	await page.getByRole('button', { name: /Salt Orchard Returns/ }).click();
	await expect(page.getByRole('status')).toContainText('Linked to Open Library');
	await page.goto('/about');
	await expect(page.getByRole('link', { name: 'Open Library' })).toBeVisible();
});
