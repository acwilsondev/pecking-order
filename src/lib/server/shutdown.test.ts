import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { connect, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { watchConnections } from './shutdown.ts';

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
