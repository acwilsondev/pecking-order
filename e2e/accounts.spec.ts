import { expect, expectPhoneFriendly, PASSWORD, shot, test } from './support/app';

test('the first person sets up, adds someone, and they sign in', async ({ page }) => {
	await page.goto('/');
	await expect(page.getByRole('heading', { name: 'Set up Pecking Order' })).toBeVisible();
	await expectPhoneFriendly(page);
	await shot(page, '20-setup');
	await page.getByLabel('Username').fill('alex');
	await page.getByLabel('Password').fill(PASSWORD);
	await page.getByRole('button', { name: 'Create admin account' }).click();
	await expect(page.getByRole('heading', { name: 'What are you ranking?' })).toBeVisible();

	await page.goto('/admin');
	await expectPhoneFriendly(page);
	await shot(page, '21-admin');
	await page.getByRole('link', { name: 'People' }).click();
	await page.getByLabel('Username').fill('sam');
	await page.getByLabel(/^Password/).fill(PASSWORD);
	await page.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(page.getByRole('status')).toHaveText('Added sam.');
	await page.getByText('Manage sam').click();
	await expectPhoneFriendly(page);
	await shot(page, '22-people');

	await page.getByRole('link', { name: 'Account' }).click();
	await expectPhoneFriendly(page);
	await shot(page, '23-account');
	await page.getByRole('button', { name: 'Sign out' }).click();
	await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
	await expectPhoneFriendly(page);

	await page.getByLabel('Username').fill('sam');
	await page.getByLabel('Password').fill('not the password');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page.getByRole('alert')).toHaveText("That username and password don't match.");
	await shot(page, '24-login');
	await page.getByLabel('Password').fill(PASSWORD);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page.getByRole('heading', { name: 'What are you ranking?' })).toBeVisible();

	await page.goto('/account');
	await page.getByLabel('Current password').fill(PASSWORD);
	await page.getByLabel('New password').fill('a different long one');
	await page.getByRole('button', { name: 'Change password' }).click();
	await expect(page.getByRole('status')).toContainText('Password changed');
});
