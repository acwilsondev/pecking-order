import type { Bucket } from './engine.ts';

export const SCORES_VISIBLE_FROM = 5;

// Best and worst score of each bucket, in tenths so the arithmetic stays in integers.
const RANGES: Record<Bucket, [top: number, bottom: number]> = {
	liked: [100, 67],
	fine: [66, 34],
	disliked: [33, 0]
};

/** The score of the item at `index` (0 is best) in a bucket of `count` items. */
export function score(bucket: Bucket, index: number, count: number): number {
	const [top, bottom] = RANGES[bucket];
	if (count <= 1) return top / 10;
	const gaps = count - 1;
	const scaled = top * gaps - (top - bottom) * index;
	// Round scaled / gaps to the nearest integer, halves up.
	return Math.floor((2 * scaled + gaps) / (2 * gaps)) / 10;
}
