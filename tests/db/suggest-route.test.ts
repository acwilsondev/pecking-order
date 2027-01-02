import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, getDb } from '#lib/server/db/app.ts';
import type { User } from '#lib/server/db/schema.ts';
import { searches } from '#lib/server/sourced.ts';
import { createItem } from '#lib/server/items.ts';
import { handle } from '../../src/hooks.server';
import { GET } from '../../src/routes/t/[slug]/suggest/+server';
import { fakeEvent, outcome } from '../support/event';
import { makeUser, starterTopic } from '../support/factories';
import { testDb } from '../support/pg';

let database: Awaited<ReturnType<typeof testDb>>;
let user: User;

beforeAll(async () => {
	database = await testDb();
	process.env.DATABASE_URL = database.url;
	user = await makeUser(database.db);
	await createItem(getDb(), user.id, {
		topicId: (await starterTopic(database.db, 'restaurants')).id,
		name: 'x'.repeat(200),
		fields: {},
		confirmedNew: true
	});
});
afterAll(async () => {
	await closeDb();
	await database.close();
});

async function suggest(slug: string, q: string, as: User | null = user) {
	const event = fakeEvent(`/t/${slug}/suggest?q=${encodeURIComponent(q)}`, { user: as });
	const result = await outcome(() =>
		(GET as (input: unknown) => Response)({ ...event, params: { slug } })
	);
	const response = result.data as Response | undefined;
	return response
		? { status: response.status, body: await response.json() }
		: { status: result.status, body: undefined };
}

describe('GET /t/[slug]/suggest', () => {
	it('answers 401, not a redirect to a page, without a session', async () => {
		const event = fakeEvent('/t/restaurants/suggest?q=a');
		const response = await (handle as (input: unknown) => Promise<Response>)({
			event,
			resolve: () => new Response('ran')
		});
		expect(response.status).toBe(401);
		expect(response.headers.get('content-type')).toContain('application/json');
		expect((await suggest('restaurants', 'a', null)).status).toBe(401);
	});

	it('answers 404 for a topic that is not there', async () => {
		expect((await suggest('nope', 'a')).status).toBe(404);
	});

	it('limits each person, apart from the TMDB limit, and says so without failing', async () => {
		const person = await makeUser(database.db);
		let answered = 0;
		let last = await suggest('restaurants', 'xx', person);
		while (last.status === 200 && answered < 200) {
			answered++;
			last = await suggest('restaurants', 'xx', person);
		}
		// Typing as fast as the add box asks is 40 searches in 10 seconds.
		expect(answered).toBeGreaterThanOrEqual(40);
		expect(answered).toBeLessThanOrEqual(80);
		expect(last).toMatchObject({
			status: 429,
			body: { results: [], problem: expect.stringContaining('Too many') }
		});
		expect((await suggest('restaurants', 'xx')).status).toBe(200);
		expect(searches.attempt(person.id)).toBe(true);
	});

	it('lists what matches, reading 200 characters of the query at most', async () => {
		const found = await suggest('restaurants', 'x'.repeat(200) + 'y'.repeat(300));
		expect(found.body.results).toHaveLength(1);
		expect((await suggest('restaurants', '')).body.results).toEqual([]);
	});
});
