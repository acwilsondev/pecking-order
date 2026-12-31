import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { connect, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { trackRequests, watchConnections } from './shutdown.ts';

let stop: (() => void) | undefined;
let server: Server | undefined;
const sockets: Socket[] = [];

afterEach(() => {
	stop?.();
	sockets.splice(0).forEach((socket) => socket.destroy());
	server?.closeAllConnections();
});

/** A server that answers after a moment, watched from before it listens. */
async function serve() {
	const connections = watchConnections();
	stop = connections.stop;
	server = createServer((_request, response) => setTimeout(() => response.end('answered'), 200));
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	const { port } = server.address() as { port: number };

	async function open(send = '') {
		const accepted = once(server!, 'connection');
		const socket = connect(port, '127.0.0.1');
		sockets.push(socket);
		let received = '';
		socket.on('data', (chunk) => (received += chunk));
		socket.on('error', () => {});
		const ended = once(socket, 'close');
		await accepted;
		if (send) {
			socket.write(send);
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
		/** Everything it got, once the server has hung up. */
		return { response: () => ended.then(() => received) };
	}
	/** As adapter-node does on SIGTERM. */
	async function close() {
		const closed = once(server!, 'close');
		server!.closeIdleConnections();
		server!.close();
		await closed;
	}
	return { connections, open, close };
}

const REQUEST = 'GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n';

describe('connections with no request under way', () => {
	// Node counts these as busy, and stops timing them out once the server is closing.
	for (const [what, sent] of [
		['never used, as a browser opens them in advance', ''],
		['left halfway through its headers', 'GET / HTTP/1.1\r\nHost: localhost\r\n']
	]) {
		it(`do not keep the server open when ${what}`, async () => {
			const { connections, open, close } = await serve();
			await open(sent);

			connections.dropWaiting();

			await close();
		}, 3000);
	}

	it('leave a request under way to be answered', async () => {
		const { connections, open, close } = await serve();
		const client = await open(REQUEST);

		connections.dropWaiting();
		await close();

		expect(await client.response()).toContain('answered');
	}, 3000);
});

// A browser keeps its connection after an answer, for longer than stopping should take.
describe('a kept connection', () => {
	const KEPT = 'GET / HTTP/1.1\r\nHost: localhost\r\n\r\n';

	it('is closed once the response under way on it has finished', async () => {
		const { connections, open, close } = await serve();
		const client = await open(KEPT);
		const began = Date.now();

		connections.dropWaiting();
		await close();

		expect(await client.response()).toContain('answered');
		expect(Date.now() - began).toBeLessThan(2000);
	}, 10_000);

	it('is closed only after the last of the responses asked for on it', async () => {
		const { connections, open, close } = await serve();
		const client = await open(KEPT + KEPT);

		connections.dropWaiting();
		await close();

		expect((await client.response()).match(/answered/g)).toHaveLength(2);
	}, 10_000);
});

describe('requests under way', () => {
	const later = <T>(ms: number, value: T) =>
		new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));

	it('are waited for, whether they answer or fail', async () => {
		const requests = trackRequests();
		const done: string[] = [];
		const answered = requests.during(() => later(50, 'answer').then((v) => done.push(v)));
		const failed = requests.during(() =>
			later(80, null).then(() => {
				done.push('failure');
				throw new Error('refused');
			})
		);
		failed.catch(() => {});

		await requests.settled(5000);

		expect(done).toEqual(['answer', 'failure']);
		await answered;
	});

	it('are not waited for past the limit', async () => {
		const requests = trackRequests();
		void requests.during(() => new Promise(() => {}));
		const began = Date.now();

		await requests.settled(100);

		expect(Date.now() - began).toBeLessThan(2000);
	});

	it('are not waited for when there are none', async () => {
		await trackRequests().settled(60_000);
	}, 1000);
});
