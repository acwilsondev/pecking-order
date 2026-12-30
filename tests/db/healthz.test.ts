import { afterAll, describe, expect, it } from 'vitest';
import { closeDb } from '#lib/server/db/app.ts';
import { GET } from '../../src/routes/healthz/+server';
import { freePort } from '../support/pg-server';
import { testDb } from '../support/pg';

afterAll(() => closeDb());

describe('GET /healthz', () => {
	it('answers ok when the database answers', async () => {
		const database = await testDb();
		await database.close();
		await closeDb();
		process.env.DATABASE_URL = database.url;

		const response = await (GET as () => Promise<Response>)();

		expect(response.status).toBe(200);
		expect(await response.text()).toBe('ok');
	});

	it('answers 503 when the database is unreachable', async () => {
		await closeDb();
		process.env.DATABASE_URL = `postgres://postgres:postgres@127.0.0.1:${await freePort()}/postgres`;

		const response = await (GET as () => Promise<Response>)();

		expect(response.status).toBe(503);
	});
});
