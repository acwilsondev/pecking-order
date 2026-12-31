/** A request can outlast its connection: the browser leaves, and the server has then "closed". */
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { getDb } from '#lib/server/db/app.ts';
import { handle, init } from '../../src/hooks.server';
import { fakeEvent } from '../support/event';
import { testDb } from '../support/pg';

const query = () => getDb().execute(sql`select 1`);
const state = () =>
	Promise.resolve()
		.then(query)
		.then(
			() => 'open',
			() => 'closed'
		);

describe('a request still under way when the app stops', () => {
	it('is finished before the database closes, which is then never opened again', async () => {
		const database = await testDb();
		await database.close();
		process.env.DATABASE_URL = database.url;
		await init();
		await query();
		let release = () => {};
		const held = new Promise<void>((resolve) => (release = resolve));
		const answer = handle({
			event: fakeEvent('/login') as never,
			resolve: async () => {
				await held;
				await query();
				return new Response('answered');
			}
		});

		(process.emit as (event: string, reason: string) => boolean)('sveltekit:shutdown', 'SIGTERM');
		await new Promise((resolve) => setTimeout(resolve, 200));
		release();

		expect(await (await answer).text()).toBe('answered');
		// Closed for good: a second pool here would keep the process alive until it was killed.
		await expect.poll(state).toBe('closed');
		expect(await state()).toBe('closed');
	});
});
