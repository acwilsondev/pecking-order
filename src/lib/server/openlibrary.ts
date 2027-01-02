/**
 * The only code that talks to Open Library (https://openlibrary.org/developers/api).
 * Requests are spaced out across the whole app, at the rate Open Library asks for.
 */
import { z } from 'zod';

export type OpenLibraryProblem = 'busy' | 'unavailable' | 'not-found';

const MESSAGES: Record<OpenLibraryProblem, string> = {
	busy: 'Open Library is busy.',
	unavailable: 'Open Library can’t be reached.',
	'not-found': 'Open Library has no such book.'
};

export class OpenLibraryError extends Error {
	constructor(readonly problem: OpenLibraryProblem) {
		super(MESSAGES[problem]);
		this.name = 'OpenLibraryError';
	}
}

const TIMEOUT_MS = 5000;
const RESULTS = 8;
const LONGEST_WAIT_MS = 3000;
const LONGEST_PAUSE_MS = 60 * 60_000;
const CACHE_MS = 10 * 60_000;
const CACHE_SIZE = 200;
const FIELDS =
	'key,title,author_name,first_publish_year,cover_i,editions,editions.title,editions.language';

export type Book = {
	/** The work id, such as OL45883W. */
	id: string;
	title: string;
	/** Only when it differs from the title. */
	originalTitle: string | null;
	author: string | null;
	year: number | null;
	coverId: number | null;
};

/** When the next request may go, and until when Open Library asked to be left alone. */
export type Gate = { next: number; until: number; latest: Map<string, symbol> };
export const createGate = (): Gate => ({ next: 0, until: 0, latest: new Map() });
const sharedGate = createGate();
const sharedCache = new Map<string, { at: number; books: Book[] }>();

const tidy = (value: string) => [...value.replaceAll('\u0000', '').trim()].slice(0, 200).join('');
const words = z.string().transform(tidy);

const docSchema = z.object({
	// Keys ending in M are editions with no work.
	key: z.string().regex(/^\/works\/OL\d+W$/),
	title: words.pipe(z.string().min(1)),
	author_name: z.array(words).optional().catch(undefined),
	first_publish_year: z.int().optional().catch(undefined),
	cover_i: z.int().positive().optional().catch(undefined),
	editions: z
		.object({
			docs: z.array(
				z.object({
					title: words.optional().catch(undefined),
					language: z.array(z.string()).optional().catch(undefined)
				})
			)
		})
		.optional()
		.catch(undefined)
});

const answerSchema = z.object({ docs: z.array(z.unknown()) });

function toBook(raw: z.infer<typeof docSchema>): Book {
	const edition = raw.editions?.docs[0];
	// A search returns whichever edition matched, in any language. A trailing series note goes.
	const english = edition?.language?.includes('eng')
		? edition.title?.replace(/\s*\([^()]*\)$/, '')
		: undefined;
	const title = english || raw.title;
	return {
		id: raw.key.slice('/works/'.length),
		title,
		originalTitle: raw.title.toLowerCase() !== title.toLowerCase() ? raw.title : null,
		author: tidy((raw.author_name ?? []).filter(Boolean).join(', ')) || null,
		year: raw.first_publish_year ?? null,
		coverId: raw.cover_i ?? null
	};
}

export type OpenLibrary = ReturnType<typeof createOpenLibrary>;

export function createOpenLibrary({
	baseUrl = process.env.OPENLIBRARY_TEST_BASE_URL || 'https://openlibrary.org',
	contact = null,
	fetch: request = fetch,
	timeoutMs = TIMEOUT_MS,
	signal: stop,
	now = Date.now,
	sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms)),
	gate = sharedGate,
	cache = sharedCache
}: {
	baseUrl?: string;
	contact?: string | null;
	fetch?: typeof fetch;
	timeoutMs?: number;
	signal?: AbortSignal;
	now?: () => number;
	sleep?: (ms: number) => Promise<void>;
	gate?: Gate;
	cache?: Map<string, { at: number; books: Book[] }>;
} = {}) {
	// 1 request a second, or 3 for an app that says who runs it.
	const spacing = contact ? 334 : 1000;

	/** Waits for a turn. A newer search by the same person takes this one's place. */
	async function turn(who?: string): Promise<boolean> {
		const ticket = Symbol();
		if (who) gate.latest.set(who, ticket);
		const deadline = now() + LONGEST_WAIT_MS;
		// A turn is taken only when it is due, so a dropped search never holds one up.
		for (;;) {
			if (who && gate.latest.get(who) !== ticket) return false;
			const time = now();
			if (time < gate.until || gate.next > deadline) throw new OpenLibraryError('busy');
			if (time >= gate.next) {
				gate.next = time + spacing;
				if (who) gate.latest.delete(who);
				return true;
			}
			await sleep(gate.next - time);
		}
	}

	async function get(q: string): Promise<Book[]> {
		const url = new URL('/search.json', baseUrl);
		url.search = new URLSearchParams({
			q,
			fields: FIELDS,
			lang: 'en',
			limit: String(RESULTS)
		}).toString();
		const headers: Record<string, string> = { accept: 'application/json' };
		headers['user-agent'] = contact ? `PeckingOrder (${contact})` : 'PeckingOrder';
		try {
			const timeout = AbortSignal.timeout(timeoutMs);
			const signal = stop ? AbortSignal.any([stop, timeout]) : timeout;
			const response = await request(url, { headers, signal });
			if (response.status === 429) {
				const seconds = Number(response.headers.get('retry-after')) || 0;
				gate.until = now() + Math.min(seconds * 1000, LONGEST_PAUSE_MS);
				await response.body?.cancel();
				throw new OpenLibraryError('busy');
			}
			if (!response.ok) {
				await response.body?.cancel();
				throw new OpenLibraryError('unavailable');
			}
			const answer = answerSchema.parse(await response.json());
			return answer.docs.flatMap((entry) => {
				const doc = docSchema.safeParse(entry);
				return doc.success ? [toBook(doc.data)] : [];
			});
		} catch (error) {
			if (error instanceof OpenLibraryError) throw error;
			throw new OpenLibraryError('unavailable');
		}
	}

	return {
		/** Null when a newer search by the same person replaced this one before it was sent. */
		async search(query: string, who?: string): Promise<Book[] | null> {
			const key = query.trim().toLowerCase();
			const held = cache.get(key);
			if (held && now() - held.at < CACHE_MS) {
				if (who) gate.latest.delete(who);
				return held.books;
			}
			if (!(await turn(who))) return null;
			const books = await get(query.trim());
			cache.delete(key);
			cache.set(key, { at: now(), books });
			if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
			return books;
		},

		async book(id: string): Promise<Book> {
			// It goes into the query, so only a work id will do.
			if (!/^OL\d+W$/.test(id)) throw new OpenLibraryError('not-found');
			await turn();
			const [found] = await get(`key:/works/${id}`);
			if (found?.id !== id) throw new OpenLibraryError('not-found');
			return found;
		}
	};
}
