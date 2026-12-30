import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { findTopicBySlug } from '#lib/server/topics.ts';
import { users } from '#lib/server/db/schema.ts';
import { handleError } from '../../src/hooks.server';
import { testDb } from '../support/pg';

let database: Awaited<ReturnType<typeof testDb>>;
beforeAll(async () => {
	database = await testDb();
});
afterAll(() => database.close());

/** What the hook writes for this error. */
function logged(error: unknown): string {
	const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
	try {
		(handleError as unknown as (input: unknown) => unknown)({
			kind: 'unknown',
			error,
			event: { url: new URL('http://localhost/login'), request: { method: 'POST' } }
		});
		return spy.mock.calls.flat().join('\n');
	} finally {
		spy.mockRestore();
	}
}

const failure = async (values: typeof users.$inferInsert) =>
	database.db
		.insert(users)
		.values(values)
		.then(
			() => {
				throw new Error('it was stored');
			},
			(error: unknown) => error
		);

describe('database errors in the log', () => {
	it('say what failed without the values', async () => {
		const row = { username: 'taken-name', displayName: 'private note', passwordHash: 'HASH123' };
		await database.db.insert(users).values(row);

		const text = logged(await failure(row));

		expect(text).toContain('23505');
		expect(text).toContain('insert into "users"');
		expect(text).toContain('POST /login');
		for (const value of ['taken-name', 'private note', 'HASH123']) {
			expect(text).not.toContain(value);
		}
	});

	it('leave out a message that quotes the value', async () => {
		const text = logged(
			await failure({ username: 'x', displayName: 'x', id: 'secret-not-a-uuid' })
		);
		expect(text).toContain('22P02');
		expect(text).not.toContain('secret-not-a-uuid');
	});

	it('still give other errors in full', () => {
		expect(logged(new Error('something broke'))).toContain('something broke');
	});

	it('do not arise from a topic address with a NUL in it', async () => {
		expect(await findTopicBySlug(database.db, 'a\u0000b')).toBeUndefined();
	});
});
