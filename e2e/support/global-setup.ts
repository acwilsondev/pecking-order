import { startPostgres } from '../../tests/support/pg-server';

export default async function setup() {
	const server = await startPostgres();
	process.env.E2E_PG_URL = server.url;
	return () => server.stop();
}
