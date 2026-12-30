/** Steps of the add-and-rank flow, as a person would take them. */
import { expect, type Page } from '@playwright/test';

export type Feeling = 'Liked it' | 'It was fine' | "Didn't like it";

export const question = (page: Page, name: string) => page.getByRole('heading', { name });
export const matchup = (page: Page) => question(page, 'Which did you prefer?');

export async function addItem(page: Page, name: string, fields: Record<string, string> = {}) {
	await page.goto('/t/restaurants/add');
	await page.getByLabel('Name').fill(name);
	for (const [label, value] of Object.entries(fields)) await page.getByLabel(label).fill(value);
	await page.getByRole('button', { name: 'Rank it' }).click();
}

export const feel = (page: Page, feeling: Feeling) =>
	page.getByRole('button', { name: feeling }).click();

export const opponentName = (page: Page) => page.getByTestId('opponent-name').innerText();

/** Answers matchups so that `name` ends up where it is in `order`, until the result shows. */
export async function answerAll(page: Page, name: string, order: string[]) {
	const result = page.getByTestId('placed');
	await expect(matchup(page).or(result)).toBeVisible();
	while (await matchup(page).isVisible()) {
		const other = await opponentName(page);
		const better = order.indexOf(name) < order.indexOf(other) ? 'new-item' : 'opponent';
		await page.getByTestId(better).click();
	}
	await expect(result).toBeVisible();
}

export async function rankItem(
	page: Page,
	name: string,
	order: string[],
	feeling: Feeling = 'Liked it',
	fields: Record<string, string> = {}
) {
	await addItem(page, name, fields);
	await feel(page, feeling);
	await answerAll(page, name, order);
}

/** The ranked list as [name, score] rows, score empty while hidden. */
export async function rankedRows(page: Page): Promise<[string, string][]> {
	await expect(page.getByTestId('ranked')).toBeVisible();
	const rows = page.getByTestId('ranked').getByRole('listitem');
	return Promise.all(
		(await rows.all()).map(async (row): Promise<[string, string]> => {
			const score = row.getByTestId('score');
			return [
				await row.getByTestId('name').innerText(),
				(await score.count()) ? await score.innerText() : ''
			];
		})
	);
}
