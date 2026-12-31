/** A stand-in for TMDB on a local port, with made-up films. Tests never reach the real one. */
import { createServer, type ServerResponse } from 'node:http';

export type FakeFilm = {
	id: number;
	title: string;
	original_title?: string;
	release_date?: string;
	poster_path?: string | null;
	directors?: string[];
	adult?: boolean;
};

/** Both kinds of key TMDB issues: the short API key and the long read access token. */
export const FAKE_KEY = '0123456789abcdef0123456789ab4f2a';
export const FAKE_TOKEN = 'eyJmYWtlIjoxfQ.eyJmYWtlIjoyfQ.c2lnbmF0dXJl';

export const FILMS: FakeFilm[] = [
	{
		id: 101,
		title: 'Sand Planet',
		release_date: '2021-09-15',
		poster_path: '/sand2021.jpg',
		directors: ['Ada Lark']
	},
	{
		id: 102,
		title: 'Sand Planet: Part Two',
		release_date: '2024-02-27',
		poster_path: '/sandtwo.jpg',
		directors: ['Ada Lark']
	},
	{
		id: 103,
		title: 'Sand Planet',
		release_date: '1984-12-14',
		poster_path: '/sand1984.jpg',
		directors: ['Bo Finch', 'Cy Wren']
	},
	{
		id: 104,
		title: 'The Quiet Harbor',
		original_title: 'Le Port Tranquille',
		release_date: '',
		poster_path: null,
		directors: []
	}
];

export type FakeTmdb = Awaited<ReturnType<typeof startFakeTmdb>>;

export async function startFakeTmdb() {
	const fake = {
		url: '',
		films: structuredClone(FILMS),
		/** How every request is answered from now on. */
		mode: 'ok' as
			| 'ok'
			| 'refused'
			| 'busy'
			| 'down'
			| 'broken'
			| 'slow'
			// A 403 that is not about the key, as a firewall in front of TMDB answers.
			| 'blocked'
			| 'forbidden-key',
		retryAfter: undefined as string | undefined,
		/** Films whose own page fails, whatever the mode. */
		failing: new Set<number>(),
		requests: [] as { path: string; query: Record<string, string>; authorization?: string }[],
		close: async () => {}
	};

	const send = (response: ServerResponse, status: number, body: unknown, headers = {}) => {
		response.writeHead(status, { 'content-type': 'application/json', ...headers });
		response.end(typeof body === 'string' ? body : JSON.stringify(body));
	};
	const listed = (film: FakeFilm) => ({
		adult: false,
		original_title: film.title,
		...film,
		directors: undefined
	});

	const server = createServer((request, response) => {
		const url = new URL(request.url!, 'http://localhost');
		const authorization = request.headers.authorization;
		fake.requests.push({
			path: url.pathname,
			query: Object.fromEntries(url.searchParams),
			authorization
		});
		if (fake.mode === 'down') return void request.socket.destroy();
		if (fake.mode === 'slow') return;
		if (fake.mode === 'broken') return send(response, 200, '<html>not JSON');
		if (fake.mode === 'blocked') return send(response, 403, '<html>Request blocked');
		if (fake.mode === 'forbidden-key') {
			return send(response, 403, { success: false, status_code: 7 });
		}
		const authorised =
			url.searchParams.get('api_key') === FAKE_KEY || authorization === `Bearer ${FAKE_TOKEN}`;
		if (fake.mode === 'refused' || !authorised) {
			return send(response, 401, { success: false, status_code: 7 });
		}
		if (fake.mode === 'busy') {
			const headers = fake.retryAfter ? { 'retry-after': fake.retryAfter } : {};
			return send(response, 429, { success: false, status_code: 25 }, headers);
		}

		if (url.pathname === '/3/authentication') return send(response, 200, { success: true });
		if (url.pathname === '/3/search/movie') {
			const query = url.searchParams.get('query')!.toLowerCase();
			const results = fake.films.filter((f) => f.title.toLowerCase().includes(query)).map(listed);
			return send(response, 200, { page: 1, results, total_results: results.length });
		}
		const id = Number(/^\/3\/movie\/(\d+)$/.exec(url.pathname)?.[1]);
		const film = fake.films.find((f) => f.id === id);
		if (fake.failing.has(id)) return send(response, 500, { success: false, status_code: 11 });
		if (!film) return send(response, 404, { success: false, status_code: 34 });
		send(response, 200, {
			...listed(film),
			credits: {
				cast: [],
				crew: [
					...(film.directors ?? []).map((name) => ({ name, job: 'Director' })),
					{ name: 'Some Writer', job: 'Writer' }
				]
			}
		});
	});

	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const address = server.address() as { port: number };
	fake.url = `http://127.0.0.1:${address.port}`;
	fake.close = () =>
		new Promise<void>((resolve) => {
			server.closeAllConnections();
			server.close(() => resolve());
		});
	return fake;
}
