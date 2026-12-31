/**
 * Lets only so much work per key run at once, in memory. The rest waits its turn, up to a
 * limit; beyond that `run` answers null without doing it.
 */
export function createGate({ running, waiting }: { running: number; waiting: number }) {
	const keys = new Map<string, { busy: number; queue: (() => void)[] }>();

	return {
		async run<T>(key: string, work: () => Promise<T>): Promise<T | null> {
			const state = keys.get(key) ?? { busy: 0, queue: [] };
			keys.set(key, state);
			if (state.busy < running) state.busy++;
			else if (state.queue.length >= waiting) return null;
			// Whoever finishes hands its place straight on.
			else await new Promise<void>((turn) => state.queue.push(turn));
			try {
				return await work();
			} finally {
				const next = state.queue.shift();
				if (next) next();
				else if (--state.busy === 0) keys.delete(key);
			}
		},
		get size(): number {
			return keys.size;
		}
	};
}
