/** The table of what you both ranked, on a narrow phone. */
import { eq } from 'drizzle-orm';
import type { Page } from '@playwright/test';
import { topics, users } from '#lib/server/db/schema.ts';
import { expect, expectPhoneFriendly, shot, test } from './support/app';
import { person, seedItem, seedRank } from './support/seed';

const TITLES = [
	'The Grand Budapest Hotel',
	'Mediterranean Kitchen',
	'Everything Everywhere All at Once',
	'Portrait of a Lady on Fire',
	'Neighbourhood Delicatessen',
	'Slice House'
];

/** The words of the table that are drawn on more than one line. */
const splitWords = (page: Page) =>
	page.getByTestId('shared').evaluate((table) => {
		const split: string[] = [];
		const walker = document.createTreeWalker(table, NodeFilter.SHOW_TEXT);
		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			for (const word of node.textContent!.matchAll(/[^\s-]+/g)) {
				const range = document.createRange();
				range.setStart(node, word.index);
				range.setEnd(node, word.index + word[0].length);
				const lines = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top)));
				if (lines.size > 1) split.push(word[0]);
			}
		}
		return split;
	});

for (const [name, posters] of [
	['Robin', false],
	['Christopher', false],
	['Bartholomew Featherstonehaugh', false],
	['Christopher', true]
] as const) {
	test(`no word or score splits, comparing with ${name}${posters ? ', with posters' : ''}`, async ({
		page,
		app,
		user
	}) => {
		const them = await person(app.db, 'them', name);
		if (posters) {
			await app.db.update(topics).set({ source: 'tmdb' }).where(eq(topics.slug, 'movies'));
		}
		const slug = posters ? 'movies' : 'restaurants';
		for (const [i, title] of TITLES.entries()) {
			const item = await seedItem(app.db, user, title, {}, slug);
			// One of each mood, and scores from 10.0 down.
			const bucket = i < 3 ? 'liked' : i < 5 ? 'fine' : 'disliked';
			await seedRank(app.db, user, item, bucket);
			await seedRank(app.db, them, item, bucket);
		}

		for (const setting of ['score', 'mood'] as const) {
			await app.db.update(users).set({ ratingDisplay: setting }).where(eq(users.id, user.id));
			for (const width of [390, 360]) {
				await page.setViewportSize({ width, height: 844 });
				await page.goto(`/t/${slug}?tab=compare&with=${them.id}`);
				await expect(page.getByTestId('shared').getByRole('row')).toHaveCount(TITLES.length + 1);
				// Phones draw text at different widths. This is about the widest, and the same everywhere:
				// Verdana, or DejaVu Sans where there is none.
				await page.addStyleTag({
					content: "body { font-family: Verdana, 'DejaVu Sans' !important }"
				});
				expect(await splitWords(page), `${setting} at ${width}px`).toEqual([]);
				await expectPhoneFriendly(page);
				const label = `${name.split(' ')[0]}${posters ? '-posters' : ''}`;
				await shot(page, `table-${label}-${setting}-${width}`);
			}
		}
	});
}
