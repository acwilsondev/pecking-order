import { describe, expect, it } from 'vitest';
import { score, SCORES_VISIBLE_FROM } from './score.ts';

describe('score', () => {
	it('gives the only liked item 10', () => {
		expect(score('liked', 0, 1)).toBe(10);
	});

	it('spaces a bucket evenly, rounding halves up', () => {
		expect([0, 1, 2, 3, 4].map((i) => score('liked', i, 5))).toEqual([10, 9.2, 8.4, 7.5, 6.7]);
	});

	it('uses the range of each bucket', () => {
		expect([score('fine', 0, 2), score('fine', 1, 2)]).toEqual([6.6, 3.4]);
		expect([score('disliked', 0, 2), score('disliked', 1, 2)]).toEqual([3.3, 0]);
	});

	it('shows scores from the fifth ranked item', () => {
		expect(SCORES_VISIBLE_FROM).toBe(5);
	});
});
