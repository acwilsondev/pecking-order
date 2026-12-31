import { describe, expect, it } from 'vitest';
import { hasPairs, pairKey, pickPair, type ArenaGroups, type Pair } from './arena.ts';

/** Items named by one letter each, best first, with how long ago each was ranked. */
function group(spec: string, ages: number[] = []) {
	return [...spec].map((id, i) => ({ id, rankedAt: 1000 - (ages[i] ?? 0) }));
}

const only = (liked: ReturnType<typeof group>): ArenaGroups => ({ liked, fine: [], disliked: [] });

const name = (pair: Pair | null) => pair && `${pair.higherId}${pair.lowerId}`;

/** A throw that never takes the one-in-five way. */
const low = () => 0.99;

/** Picks until there is nothing left, marking each as shown. */
function all(groups: ArenaGroups, random: () => number, wider: boolean, shown = new Set<string>()) {
	const picked: Pair[] = [];
	for (let pair; (pair = pickPair(groups, shown, random, wider));) {
		picked.push(pair);
		shown.add(pairKey(pair.higherId, pair.lowerId));
	}
	return picked;
}

describe('whether there is anything to ask', () => {
	it('needs two items in one group', () => {
		expect(hasPairs({ liked: group('a'), fine: group('b'), disliked: group('c') })).toBe(false);
		expect(hasPairs({ liked: [], fine: group('bc'), disliked: [] })).toBe(true);
	});
});

describe('picking a pair', () => {
	it('names the same pair whichever way round', () => {
		expect(pairKey('a', 'b')).toBe(pairKey('b', 'a'));
	});

	it('has nothing for a group of one', () => {
		expect(pickPair(only(group('a')), new Set(), low, false)).toBeNull();
		expect(pickPair(only(group('a')), new Set(), low, true)).toBeNull();
	});

	it('starts with the neighbours holding the item ranked longest ago', () => {
		// d is oldest, then c.
		const groups = only(group('abcde', [1, 2, 30, 90, 3]));

		expect(name(pickPair(groups, new Set(), low, false))).toBe('cd');
		expect(name(pickPair(groups, new Set([pairKey('c', 'd')]), low, false))).toBe('de');
	});

	it('takes groups separately and puts the higher item first', () => {
		const groups: ArenaGroups = {
			liked: group('ab'),
			fine: group('cd', [50, 50]),
			disliked: group('e', [99])
		};

		expect(pickPair(groups, new Set(), low, false)).toEqual({
			bucket: 'fine',
			higherId: 'c',
			lowerId: 'd'
		});
		expect(all(groups, low, true).map(name)).toEqual(['cd', 'ab']);
	});

	it('goes a little further apart about one time in five', () => {
		const groups = only(group('abcdef'));

		const far = pickPair(groups, new Set(), () => 0.1, false)!;
		const near = pickPair(groups, new Set(), () => 0.2, false)!;

		const distance = (p: Pair) => 'abcdef'.indexOf(p.lowerId) - 'abcdef'.indexOf(p.higherId);
		expect(distance(far)).toBeGreaterThanOrEqual(2);
		expect(distance(far)).toBeLessThanOrEqual(3);
		expect(distance(near)).toBe(1);
	});

	it('mixes roughly four neighbours to one wider pair', () => {
		const groups = only(group('abcdefghijklmnopqrstuvwxyz'));
		let seed = 1;
		const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
		const shown = new Set<string>();
		let wider = 0;
		for (let i = 0; i < 20; i++) {
			const pair = pickPair(groups, shown, random, false)!;
			shown.add(pairKey(pair.higherId, pair.lowerId));
			if (pair.lowerId.charCodeAt(0) - pair.higherId.charCodeAt(0) > 1) wider++;
		}
		expect(wider).toBeGreaterThan(0);
		expect(wider).toBeLessThan(10);
	});

	it('is done once every neighbouring pair has been shown, though wider ones remain', () => {
		const groups = only(group('abcd'));
		const shown = new Set([pairKey('a', 'b'), pairKey('b', 'c'), pairKey('c', 'd')]);

		// Even when the throw would have gone wider.
		expect(pickPair(groups, shown, () => 0, false)).toBeNull();
	});

	it('carries on with ever wider pairs until none are left', () => {
		const groups = only(group('abcde'));
		const shown = new Set(['ab', 'bc', 'cd', 'de'].map((p) => pairKey(p[0]!, p[1]!)));

		expect(all(groups, () => 0, true, shown).map(name)).toEqual([
			'ac',
			'bd',
			'ce',
			'ad',
			'be',
			'ae'
		]);
	});

	it('never shows a pair twice', () => {
		const groups = only(group('abcdef'));
		let seed = 7;
		const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;

		const picked = all(groups, random, true).map((p) => pairKey(p.higherId, p.lowerId));

		expect(picked).toHaveLength(15);
		expect(new Set(picked).size).toBe(15);
	});

	it('lets chance choose among equally old pairs', () => {
		const groups = only(group('abcd'));
		const throws = (values: number[]) => () => values.shift() ?? 0.99;

		expect(name(pickPair(groups, new Set(), throws([0.99, 0]), false))).toBe('ab');
		expect(name(pickPair(groups, new Set(), throws([0.99, 0.99]), false))).toBe('cd');
	});
});
