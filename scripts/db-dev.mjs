// A persistent local Postgres for development: npm run db:dev
import { existsSync } from 'node:fs';
import EmbeddedPostgres from 'embedded-postgres';

const port = Number(process.env.PGPORT ?? 5499);
const databaseDir = '.pgdata';
const first = !existsSync(databaseDir);
const pg = new EmbeddedPostgres({
	databaseDir,
	user: 'postgres',
	password: 'postgres',
	port,
	persistent: true,
	initdbFlags: ['--encoding=UTF8', '--locale=C']
});

if (first) await pg.initialise();
await pg.start();
if (first) await pg.createDatabase('pecking');

console.log(`\nDATABASE_URL=postgres://postgres:postgres@127.0.0.1:${port}/pecking\n`);
for (const signal of ['SIGINT', 'SIGTERM']) {
	process.on(signal, async () => {
		await pg.stop();
		process.exit(0);
	});
}
