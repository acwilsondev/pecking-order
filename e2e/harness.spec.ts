/** The test harness itself: each test must be talking to its own app. */
import { once } from 'node:events';
import { createServer } from 'node:http';
import { freePort } from '../tests/support/port';
import { emptyDatabase, expect, startApp, test } from './support/app';

test('an app is not mistaken for whatever took its port', async () => {
	const other = createServer((_request, response) => response.end('ok'));
	other.listen(0, '127.0.0.1');
	await once(other, 'listening');
	const taken = (other.address() as { port: number }).port;
	const ports = [taken, await freePort()];

	const app = await startApp(
		{ DATABASE_URL: await emptyDatabase(), TMDB_TEST_BASE_URL: 'http://127.0.0.1:9' },
		async () => ports.shift()!
	);

	expect(new URL(app.url).port).not.toBe(String(taken));
	await app.stop();
	other.close();
});
