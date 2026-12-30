import { expect, test } from './support/app';
import { seedItem, seedRank } from './support/seed';

test('can be installed, with its manifest and icons open to anyone', async ({ page, request }) => {
	const response = await request.get('/manifest.webmanifest', { maxRedirects: 0 });
	expect(response.status()).toBe(200);
	const manifest = await response.json();
	expect(manifest).toMatchObject({ name: 'Pecking Order', start_url: '/', display: 'standalone' });
	expect(manifest.icons.map((i: { sizes: string }) => i.sizes)).toEqual(
		expect.arrayContaining(['192x192', '512x512'])
	);
	for (const icon of manifest.icons) {
		const image = await request.get(icon.src, { maxRedirects: 0 });
		expect(image.status(), icon.src).toBe(200);
		expect(image.headers()['content-type']).toBe('image/png');
	}

	await page.goto('/setup');
	await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
		'href',
		'/manifest.webmanifest'
	);
	await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
});

test('the service worker keeps static files and never a signed-in page', async ({
	page,
	app,
	user
}) => {
	const item = await seedItem(app.db, user, 'Private Place');
	await seedRank(app.db, user, item);
	await page.goto('/');
	await page.evaluate(() => navigator.serviceWorker.ready);
	await page.reload();
	expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

	const visited = ['/', '/t/restaurants', `/t/restaurants/item/${item.id}`, '/account', '/admin'];
	for (const path of visited) await page.goto(path);
	// Client-side navigation fetches page data, which must not be kept either.
	await page.getByRole('link', { name: 'Pecking Order' }).click();
	await page.getByRole('link', { name: /Restaurants/ }).click();
	await expect(page.getByText('Private Place')).toBeVisible();

	const cached = await page.evaluate(async () => {
		const paths: string[] = [];
		for (const name of await caches.keys()) {
			const cache = await caches.open(name);
			for (const request of await cache.keys()) paths.push(new URL(request.url).pathname);
		}
		return paths;
	});

	expect(cached.length).toBeGreaterThan(0);
	const notStatic = cached.filter(
		(path) =>
			!path.startsWith('/_app/immutable/') &&
			!/^\/(manifest\.webmanifest|[\w-]+\.(png|svg|txt))$/.test(path)
	);
	expect(notStatic).toEqual([]);
});
