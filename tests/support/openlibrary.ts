/** A stand-in for Open Library on a local port, with made-up books. Tests never reach the real one. */
import { createServer } from 'node:http';

export const BOOKS = [
	{
		key: '/works/OL1W',
		title: 'Salt Orchard',
		author_name: ['Ida Vale'],
		first_publish_year: 1965,
		cover_i: 11
	},
	{
		key: '/works/OL2W',
		title: 'Salt Orchard Returns',
		author_name: ['Ida Vale'],
		first_publish_year: 1969,
		cover_i: 12
	},
	{ key: '/works/OL3W', title: 'Lantern Ferry' }
];

export type FakeOpenLibrary = Awaited<ReturnType<typeof startFakeOpenLibrary>>;

export async function startFakeOpenLibrary() {
	const fake = {
		url: '',
		mode: 'ok' as 'ok' | 'down' | 'busy',
		requests: [] as { q: string; agent: string | undefined }[],
		close: async () => {}
	};
	const server = createServer((request, response) => {
		const q = new URL(request.url!, 'http://localhost').searchParams.get('q')!;
		fake.requests.push({ q, agent: request.headers['user-agent'] });
		if (fake.mode === 'down') return void request.socket.destroy();
		if (fake.mode === 'busy') return void response.writeHead(429).end();
		const id = /^key:(.+)$/.exec(q)?.[1];
		const docs = BOOKS.filter((book) =>
			id ? book.key === id : book.title.toLowerCase().includes(q.toLowerCase())
		);
		response.writeHead(200, { 'content-type': 'application/json' });
		response.end(JSON.stringify({ numFound: docs.length, docs }));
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
