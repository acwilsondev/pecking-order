import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setRatingDisplay } from '#lib/server/auth/users.ts';
import type { Db } from '#lib/server/db/index.ts';
import { users } from '#lib/server/db/schema.ts';
import { InputError } from '#lib/server/errors.ts';
import { makeUser } from '../support/factories';
import { testDb } from '../support/pg';

let db: Db;
let close: () => Promise<void>;
beforeAll(async () => ({ db, close } = await testDb()));
afterAll(() => close());

const stored = async (id: string) =>
	(await db.select().from(users).where(eq(users.id, id)))[0]!.ratingDisplay;

describe('how ratings are shown', () => {
	it('is the score until somebody chooses otherwise, and theirs alone', async () => {
		const [one, two] = [await makeUser(db), await makeUser(db)];
		expect(await stored(one.id)).toBe('score');

		await setRatingDisplay(db, one.id, 'mood');

		expect([await stored(one.id), await stored(two.id)]).toEqual(['mood', 'score']);
		await setRatingDisplay(db, one.id, 'score');
		expect(await stored(one.id)).toBe('score');
	});

	it('refuses anything else', async () => {
		const user = await makeUser(db);
		await expect(setRatingDisplay(db, user.id, 'stars')).rejects.toThrow(InputError);
		expect(await stored(user.id)).toBe('score');
	});
});
