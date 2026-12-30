const MAX_TRIES = 5;
const WINDOW_MS = 15 * 60_000;

/**
 * Counts tries per name, in memory. A try is counted before the password is checked, so
 * parallel guesses can't slip past, and a success clears the count.
 */
export function createLimiter(now: () => number = Date.now) {
	const tries = new Map<string, number[]>();
	const recent = (key: string) => (tries.get(key) ?? []).filter((at) => now() - at < WINDOW_MS);

	return {
		attempt(key: string): boolean {
			if (tries.size > 10_000) {
				for (const other of tries.keys()) if (!recent(other).length) tries.delete(other);
			}
			const times = recent(key);
			if (times.length >= MAX_TRIES) return false;
			tries.set(key, [...times, now()]);
			return true;
		},
		reset(key: string): void {
			tries.delete(key);
		}
	};
}
