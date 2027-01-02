import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createGate, createOpenLibrary } from '#lib/server/openlibrary.ts';

const fixture = (name: string) =>
	readFileSync(new URL(`../support/fixtures/openlibrary/${name}.json`, import.meta.url), 'utf8');

function client(name: string, { status = 200, contact = null as string | null } = {}) {
	const asked: { url: URL; agent: string | undefined; at: number }[] = [];
	let time = 1_000_000;
	const library = createOpenLibrary({
		baseUrl: 'http://openlibrary.test',
		contact,
		gate: createGate(),
		cache: new Map(),
		now: () => time,
		sleep: async (ms) => {
			time += ms;
		},
		fetch: async (url, init) => {
			const headers = init!.headers as Record<string, string>;
			asked.push({ url: url as URL, agent: headers['user-agent'], at: time });
			return new Response(fixture(name), { status, headers: { 'retry-after': '60' } });
		}
	});
	return { library, asked };
}

describe('Open Library', () => {
	it('reads a search, without the series note on an edition title', async () => {
		const books = (await client('search').library.search('dune'))!;
		expect(books[0]).toEqual({
			id: 'OL893414W',
			title: 'Dune',
			originalTitle: null,
			author: 'Frank Herbert',
			year: 1965,
			coverId: 11481354
		});
		expect(books.map((b) => b.title)).toContain('Children of Dune');
	});

	it('takes the English title on a lookup and keeps the original', async () => {
		const book = await client('by-key-translated').library.book('OL274505W');
		expect(book).toMatchObject({
			title: 'One hundred years of solitude',
			originalTitle: 'Cien años de soledad'
		});
	});

	it('ignores an edition title that is not English', async () => {
		const books = (await client('translated').library.search('cien años'))!;
		expect(books[0]!.title).toBe('Cien años de soledad');
	});

	it('leaves out editions that have no work', async () => {
		const books = (await client('sparse').library.search('pamphlet'))!;
		expect(books).toEqual([]);
	});

	it('says there is no such book, and never sends a bad id', async () => {
		const { library, asked } = client('missing-key');
		await expect(library.book('OL999999999W')).rejects.toMatchObject({ problem: 'not-found' });
		await expect(library.book('OL1W OR *')).rejects.toMatchObject({ problem: 'not-found' });
		expect(asked).toHaveLength(1);
	});

	it('spaces requests by a second, or a third of one with a contact', async () => {
		for (const [contact, gap] of [
			[null, 1000],
			['a@example.org', 334]
		] as const) {
			const { library, asked } = client('search', { contact });
			await library.search('one');
			await library.search('two');
			expect(asked[1]!.at - asked[0]!.at).toBe(gap);
			expect(asked[0]!.agent).toBe(contact ? `PeckingOrder (${contact})` : 'PeckingOrder');
		}
	});

	it('drops a waiting search when the same person types on, and caches answers', async () => {
		const { library, asked } = client('search');
		await library.search('first', 'ann');
		const [old, newer] = await Promise.all([
			library.search('du', 'ann'),
			library.search('dune', 'ann')
		]);
		expect(old).toBeNull();
		expect(newer).not.toBeNull();
		await library.search('DUNE ', 'ann');
		expect(asked.map((a) => a.url.searchParams.get('q'))).toEqual(['first', 'dune']);
	});

	it('leaves Open Library alone after a 429', async () => {
		const { library, asked } = client('search', { status: 429 });
		await expect(library.search('one')).rejects.toMatchObject({ problem: 'busy' });
		await expect(library.search('two')).rejects.toMatchObject({ problem: 'busy' });
		expect(asked).toHaveLength(1);
	});
});
