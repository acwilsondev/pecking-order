import { once } from 'node:events';
import { connect } from 'node:net';
import { expect, test } from './support/app';

test('the app exits at once though a browser still holds spare connections', async ({ app }) => {
	const { hostname, port } = new URL(app.url);
	// One never used, and one that stopped halfway through its request.
	for (const sent of ['', 'GET /healthz HTTP/1.1\r\n']) {
		const socket = connect(Number(port), hostname);
		socket.on('error', () => {});
		await once(socket, 'connect');
		socket.write(sent);
	}
	// Answered only once the server has taken on the connections before it.
	expect((await fetch(`${app.url}/healthz`)).status).toBe(200);

	const began = Date.now();
	await app.stop();

	// Left alone, they are cut off only when adapter-node gives up, after 30 seconds.
	expect(Date.now() - began).toBeLessThan(10_000);
});
