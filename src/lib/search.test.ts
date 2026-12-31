import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSearch } from './search.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** A search whose requests are answered by hand. */
function setup() {
	const asked: { query: string; signal: AbortSignal; reply: (answer: string) => void }[] = [];
	const shown: (string | null)[] = [];
	const search = createSearch<string>(
		(query, signal) =>
			new Promise((reply) => {
				asked.push({ query, signal, reply });
			}),
		(answer) => shown.push(answer)
	);
	return { search, asked, shown };
}

describe('searching while typing', () => {
	it('asks once, 250 ms after the last key', async () => {
		const { search, asked } = setup();
		search('du');
		await vi.advanceTimersByTimeAsync(200);
		search('dun');
		await vi.advanceTimersByTimeAsync(249);
		expect(asked).toEqual([]);
		await vi.advanceTimersByTimeAsync(1);
		expect(asked.map((a) => a.query)).toEqual(['dun']);
	});

	it('asks from 2 characters, counting an emoji once, and clears below that', async () => {
		const { search, asked, shown } = setup();
		search('🍣');
		search(' a ');
		await vi.advanceTimersByTimeAsync(1000);
		expect(asked).toEqual([]);
		expect(shown).toEqual([null, null]);
	});

	it('never lets an older answer replace a newer one', async () => {
		const { search, asked, shown } = setup();
		search('du');
		await vi.advanceTimersByTimeAsync(250);
		search('dune');
		await vi.advanceTimersByTimeAsync(250);
		asked[1]!.reply('new');
		asked[0]!.reply('old');
		await vi.advanceTimersByTimeAsync(0);
		expect(shown).toEqual(['new']);
		expect(asked[0]!.signal.aborted).toBe(true);
	});

	it('shows nothing when a request fails', async () => {
		const shown: (string | null)[] = [];
		const search = createSearch<string>(
			() => Promise.reject(new Error('offline')),
			(answer) => shown.push(answer)
		);
		search('dune');
		await vi.advanceTimersByTimeAsync(250);
		expect(shown).toEqual([null]);
	});
});

describe('whether a search is still pending', () => {
	it('is so from the typing until the answer', async () => {
		const { search, asked } = setup();
		expect(search.pending()).toBe(false);
		search('du');
		expect(search.pending()).toBe(true);
		await vi.advanceTimersByTimeAsync(250);
		expect(search.pending()).toBe(true);
		asked[0]!.reply('found');
		await vi.advanceTimersByTimeAsync(0);
		expect(search.pending()).toBe(false);
	});

	it('is not so after a failure, or once too little is left to search for', async () => {
		const failing = createSearch<string>(
			() => Promise.reject(new Error('offline')),
			() => {}
		);
		failing('dune');
		await vi.advanceTimersByTimeAsync(250);
		expect(failing.pending()).toBe(false);
		const { search } = setup();
		search('du');
		search('');
		expect(search.pending()).toBe(false);
	});
});
