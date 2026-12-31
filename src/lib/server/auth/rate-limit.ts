const WINDOW_MS = 15 * 60_000;
const SWEEP_MS = 60_000;

/**
 * Counts tries per key over 15 minutes (or `windowMs`), in memory, holding at most `maxKeys` keys. A try is
 * counted before the password is checked, so parallel guesses can't slip past.
 *
 * When it is full, a new key takes the place of the one with the fewest tries. A key at its
 * limit is never dropped to make room. If every place is at its limit, the new key is let
 * through uncounted rather than locking out everyone who has not tried yet.
 */
export function createLimiter({
	max,
	maxKeys = 10_000,
	windowMs = WINDOW_MS,
	now = Date.now
}: {
	max: number;
	windowMs?: number;
	maxKeys?: number;
	now?: () => number;
}) {
	const tries = new Map<string, number[]>();
	let swept = now();
	const recent = (key: string) => (tries.get(key) ?? []).filter((at) => now() - at < windowMs);

	function sweep() {
		swept = now();
		for (const key of tries.keys()) if (!recent(key).length) tries.delete(key);
	}

	/** Frees one place if there is a key below its limit. */
	function makeRoom(): boolean {
		let victim: string | undefined;
		let fewest = max;
		for (const key of tries.keys()) {
			const count = recent(key).length;
			if (count < fewest) [victim, fewest] = [key, count];
			// Nothing can be cheaper to lose than a single try.
			if (fewest <= 1) break;
		}
		return victim === undefined ? false : tries.delete(victim);
	}

	return {
		attempt(key: string): boolean {
			if (now() - swept >= SWEEP_MS) sweep();
			const times = recent(key);
			if (times.length >= max) return false;
			if (tries.has(key) || tries.size < maxKeys || makeRoom()) tries.set(key, [...times, now()]);
			return true;
		},
		/** Takes back one try, for one that turned out not to be a failure. */
		refund(key: string): void {
			const times = recent(key).slice(0, -1);
			if (times.length) tries.set(key, times);
			else tries.delete(key);
		},
		reset(key: string): void {
			tries.delete(key);
		},
		get size(): number {
			return tries.size;
		}
	};
}
