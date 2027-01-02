/**
 * Searching while somebody types: waits for a pause, and an older answer never replaces a newer
 * one. `show` gets null when there is nothing to show. `pending()` is true from the typing until
 * the answer, or the failure, is in.
 */
export function createSearch<T>(
	request: (query: string, signal: AbortSignal) => Promise<T>,
	show: (answer: T | null) => void,
	delay = 250,
	minLength = 2
): ((typed: string) => void) & { pending: () => boolean } {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let current = new AbortController();

	let waiting = false;

	const search = (typed: string) => {
		clearTimeout(timer);
		current.abort();
		current = new AbortController();
		const { signal } = current;
		const query = typed.trim();
		waiting = [...query].length >= minLength;
		if (!waiting) return show(null);
		timer = setTimeout(async () => {
			const answer = await request(query, signal).catch(() => null);
			if (signal.aborted) return;
			waiting = false;
			show(answer);
		}, delay);
	};
	return Object.assign(search, { pending: () => waiting });
}
