/**
 * Searching while somebody types: waits for a pause, and an older answer never replaces a newer
 * one. `show` gets null when there is nothing to show.
 */
export function createSearch<T>(
	request: (query: string, signal: AbortSignal) => Promise<T>,
	show: (answer: T | null) => void,
	delay = 250
): (typed: string) => void {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let current = new AbortController();

	return (typed) => {
		clearTimeout(timer);
		current.abort();
		current = new AbortController();
		const { signal } = current;
		const query = typed.trim();
		if ([...query].length < 2) return show(null);
		timer = setTimeout(async () => {
			const answer = await request(query, signal).catch(() => null);
			if (!signal.aborted) show(answer);
		}, delay);
	};
}
