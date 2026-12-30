import { describe, expect, it } from 'vitest';
import { answer, opponentIndex, start } from './engine.ts';

/** Answer every matchup truthfully for an item that belongs at `target`. */
function place(count: number, target: number) {
	let placement = start(count);
	let answers = 0;
	for (let i = opponentIndex(placement); i !== null; i = opponentIndex(placement)) {
		// The item at index i sits below the new one when the target is at or above i.
		placement = answer(placement, target <= i ? 'new' : 'existing');
		answers++;
	}
	return { index: placement.lo, answers };
}

describe('matchups', () => {
	it('asks nothing for the first item', () => {
		expect(opponentIndex(start(0))).toBeNull();
		expect(start(0).lo).toBe(0);
	});

	it('lands on the target for every list up to 100 items', () => {
		for (let count = 0; count <= 100; count++) {
			for (let target = 0; target <= count; target++) {
				expect(place(count, target).index).toBe(target);
			}
		}
	});

	it('never asks more than 7 questions for 100 items', () => {
		const counts = Array.from({ length: 101 }, (_, target) => place(100, target).answers);
		expect(Math.max(...counts)).toBe(7);
	});

	it('puts a tie just below the opponent', () => {
		expect(answer(start(3), 'tie')).toEqual({ lo: 2, hi: 2 });
	});

	it('refuses an answer when there is nothing to ask', () => {
		expect(() => answer(start(0), 'new')).toThrow();
	});
});
