/**
 * Which two items the "You sure?" arena asks about next. A pair is always within one group.
 * Neighbours come first, as a second opinion on them is the likeliest to change something.
 */
import { BUCKETS, type Bucket } from './engine.ts';

export type Contender = { id: string; rankedAt: number };
/** Each group, best first. */
export type ArenaGroups = Record<Bucket, readonly Contender[]>;
export type Pair = { bucket: Bucket; higherId: string; lowerId: string };

/** How often a pair from a little further apart is asked about, while neighbours remain. */
const WIDER_CHANCE = 0.2;
/** How far apart "a little further" goes, in places. Neighbours are 1 apart. */
const WIDER_REACH = 3;

export const pairKey = (a: string, b: string): string => (a < b ? `${a} ${b}` : `${b} ${a}`);

export const hasPairs = (groups: ArenaGroups): boolean =>
	BUCKETS.some((bucket) => groups[bucket].length > 1);

type Candidate = Pair & { older: number; newer: number };

/** The pairs not yet shown whose places are `from` to `to` apart. */
function unshown(groups: ArenaGroups, shown: ReadonlySet<string>, from: number, to = from) {
	const found: Candidate[] = [];
	for (const bucket of BUCKETS) {
		const items = groups[bucket];
		for (let apart = from; apart <= to; apart++) {
			for (let i = 0; i + apart < items.length; i++) {
				const higher = items[i]!;
				const lower = items[i + apart]!;
				if (shown.has(pairKey(higher.id, lower.id))) continue;
				found.push({
					bucket,
					higherId: higher.id,
					lowerId: lower.id,
					older: Math.min(higher.rankedAt, lower.rankedAt),
					newer: Math.max(higher.rankedAt, lower.rankedAt)
				});
			}
		}
	}
	return found;
}

/** The pair holding the item ranked longest ago; chance settles a draw. */
function stalest(candidates: Candidate[], random: () => number): Pair {
	const order = (a: Candidate, b: Candidate) => a.older - b.older || a.newer - b.newer;
	const first = candidates.reduce((best, next) => (order(next, best) < 0 ? next : best));
	const equals = candidates.filter((candidate) => !order(candidate, first));
	const { bucket, higherId, lowerId } = equals[Math.floor(random() * equals.length)]!;
	return { bucket, higherId, lowerId };
}

/**
 * The next pair, or null when this visit has nothing left to ask: every pair of neighbours has
 * been shown or, with `wider`, every pair there is.
 */
export function pickPair(
	groups: ArenaGroups,
	shown: ReadonlySet<string>,
	random: () => number,
	wider: boolean
): Pair | null {
	const longest = Math.max(...BUCKETS.map((bucket) => groups[bucket].length)) - 1;
	if (wider) {
		for (let apart = 1; apart <= longest; apart++) {
			const candidates = unshown(groups, shown, apart);
			if (candidates.length) return stalest(candidates, random);
		}
		return null;
	}
	const neighbours = unshown(groups, shown, 1);
	if (!neighbours.length) return null;
	const further = random() < WIDER_CHANCE ? unshown(groups, shown, 2, WIDER_REACH) : [];
	return stalest(further.length ? further : neighbours, random);
}
