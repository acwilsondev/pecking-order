import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { freePort } from './port';

/** A throwaway Postgres on a free port, so test suites can run side by side. */
export async function startPostgres(): Promise<{ url: string; stop(): Promise<void> }> {
	const dir = await mkdtemp(join(tmpdir(), 'pecking-order-pg-'));
	const port = await freePort();
	const pg = new EmbeddedPostgres({
		databaseDir: join(dir, 'data'),
		user: 'postgres',
		password: 'postgres',
		port,
		persistent: false,
		initdbFlags: ['--encoding=UTF8', '--locale=C'],
		onLog: () => {}
	});
	await pg.initialise();
	await pg.start();
	return {
		url: `postgres://postgres:postgres@127.0.0.1:${port}/postgres`,
		async stop() {
			await pg.stop();
			await rm(dir, { recursive: true, force: true, maxRetries: 5 });
		}
	};
}
