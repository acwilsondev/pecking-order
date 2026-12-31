import { once } from 'node:events';
import { Agent, request } from 'node:http';
import { connect } from 'node:net';
import { expect, test } from './support/app';
import { person } from './support/seed';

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

test('a form post under way is answered, and its kept connection does not hold up the exit', async ({
	app
}) => {
	await person(app.db, 'alex', 'Alex');
	const body = 'username=alex&password=not-the-password';
	const agent = new Agent({ keepAlive: true });
	const post = request(`${app.url}/login`, {
		method: 'POST',
		agent,
		headers: {
			origin: app.url,
			'content-type': 'application/x-www-form-urlencoded',
			'content-length': body.length
		}
	});
	const answered = new Promise<number>((done, failed) => {
		post.on('response', (response) => done(response.resume().statusCode!));
		post.on('error', failed);
	});
	// Stopped while the password is being checked.
	post.end(body);
	await new Promise((done) => setTimeout(done, 15));
	const began = Date.now();
	await app.stop();

	expect(await answered).toBe(400);
	// The server would otherwise keep the connection for 5 seconds more.
	expect(Date.now() - began).toBeLessThan(3_000);
	agent.destroy();
});
