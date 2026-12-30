/** How the newcomer felt: it sorts an item into one of three separately ranked groups. */
export type Bucket = 'liked' | 'fine' | 'disliked';
export const BUCKETS: readonly Bucket[] = ['liked', 'fine', 'disliked'];

/** Who was preferred in a matchup. */
export type Result = 'new' | 'existing' | 'tie';

/** The span of insert positions still possible. Done when lo === hi; lo is the insert index. */
export type Placement = { lo: number; hi: number };

/** A placement into a list of `count` items, best first. */
export function start(count: number): Placement {
	return { lo: 0, hi: count };
}

/** The index of the item to compare against next, or null when the place is found. */
export function opponentIndex(p: Placement): number | null {
	return p.lo < p.hi ? Math.floor((p.lo + p.hi) / 2) : null;
}

export function answer(p: Placement, r: Result): Placement {
	const mid = opponentIndex(p);
	if (mid === null) throw new Error('There is no matchup to answer');
	if (r === 'new') return { lo: p.lo, hi: mid };
	if (r === 'existing') return { lo: mid + 1, hi: p.hi };
	return { lo: mid + 1, hi: mid + 1 };
}
