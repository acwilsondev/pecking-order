import { eq } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { removeApiKey, saveApiKey } from '#lib/server/connections.ts';
import { closeDb, getDb } from '#lib/server/db/app.ts';
import { items, rankings, topics, wants, type Topic, type User } from '#lib/server/db/schema.ts';
import { InputError, NotFound } from '#lib/server/errors.ts';
import { addFromSource, linkItem, refreshFilms, unlinkItem } from '#lib/server/sourced.ts';
import { createTmdb } from '#lib/server/tmdb.ts';
import { createItem, deleteItem, getItem, updateItem } from '#lib/server/items.ts';
import { saveRanking } from '#lib/server/rankings.ts';
import { saveTopic } from '#lib/server/topics.ts';
import { addWant } from '#lib/server/wants.ts';
import * as addPage from '../../src/routes/t/[slug]/add/+page.server';
import { GET } from '../../src/routes/t/[slug]/suggest/source/+server';
import { fakeEvent, outcome } from '../support/event';
import { makeUser, starterTopic } from '../support/factories';
import { testDb } from '../support/pg';
import { FAKE_KEY, FILMS, startFakeTmdb, type FakeTmdb } from '../support/tmdb';

let database: Awaited<ReturnType<typeof testDb>>;
let tmdb: FakeTmdb;
let user: User;
let other: User;
let movies: Topic;

beforeAll(async () => {
	database = await testDb();
	tmdb = await startFakeTmdb();
	process.env.DATABASE_URL = database.url;
	vi.stubEnv('TMDB_TEST_BASE_URL', tmdb.url);
	user = await makeUser(getDb(), { isAdmin: true });
	other = await makeUser(getDb());
	await saveApiKey(getDb(), FAKE_KEY);
	const starter = await starterTopic(getDb(), 'movies');
	movies = await saveTopic(getDb(), { ...starter, source: 'tmdb' }, starter.id);
});
afterAll(async () => {
	vi.unstubAllEnvs();
	await closeDb();
	await database.close();
	await tmdb.close();
});
beforeEach(async () => {
	tmdb.mode = 'ok';
	tmdb.films = structuredClone(FILMS);
	tmdb.requests.length = 0;
	await getDb().delete(items);
});

const all = () => getDb().select().from(items).orderBy(items.createdAt);

async function typed(name: string, fields = {}, topicId = movies.id) {
	const result = await createItem(getDb(), user.id, {
		topicId,
		name,
		fields,
		confirmedNew: true
	});
	if (result.kind !== 'created') throw new Error('not created');
	return result.item;
}

async function added(tmdbId: number, as = user) {
	const result = await addFromSource(getDb(), as.id, movies.id, tmdbId);
	if (result.kind === 'ask') throw new Error('asked');
	return result.item;
}

describe('adding a film', () => {
	it('takes everything from TMDB', async () => {
		const item = await added(103);

		expect(item).toMatchObject({
			name: 'Sand Planet',
			nameKey: 'sand planet',
			fields: { year: 1984, director: 'Bo Finch, Cy Wren' },
			source: 'tmdb',
			sourceId: '103',
			posterPath: '/sand1984.jpg',
			originalTitle: null,
			createdBy: user.id
		});
		expect(item.refreshedAt).toBeInstanceOf(Date);
		expect(await added(104)).toMatchObject({
			fields: {},
			posterPath: null,
			originalTitle: 'Le Port Tranquille'
		});
	});

	it('uses the item somebody already added, even with TMDB down', async () => {
		const item = await added(101);
		tmdb.mode = 'down';
		expect((await added(101, other)).id).toBe(item.id);
	});

	it('makes one item when two people pick it at once', async () => {
		const [a, b] = await Promise.all([added(101), added(101, other)]);
		expect(a.id).toBe(b.id);
		expect(await all()).toHaveLength(1);
	});

	it('asks about a hand-typed item with that name, and not about another film', async () => {
		await added(103);
		const hand = await typed('sand planet');

		const result = await addFromSource(getDb(), user.id, movies.id, 101);

		expect(result).toMatchObject({ kind: 'ask', matches: [{ id: hand.id }] });
		expect(await all()).toHaveLength(2);
		const second = await addFromSource(getDb(), user.id, movies.id, 101, { confirmedNew: true });
		expect(second.kind).toBe('created');
		expect(await all()).toHaveLength(3);
	});

	it('says why it cannot: down, no key, no source, archived', async () => {
		const add = (topicId = movies.id) => addFromSource(getDb(), user.id, topicId, 101);
		tmdb.mode = 'down';
		await expect(add()).rejects.toThrow('by hand');
		tmdb.mode = 'ok';
		await expect(addFromSource(getDb(), user.id, movies.id, 999)).rejects.toThrow(InputError);
		await expect(add((await starterTopic(getDb(), 'restaurants')).id)).rejects.toThrow(InputError);
		await removeApiKey(getDb());
		await expect(add()).rejects.toThrow(InputError);
		await saveApiKey(getDb(), FAKE_KEY);
		await getDb().update(topics).set({ archived: true }).where(eq(topics.id, movies.id));
		await expect(add()).rejects.toThrow('archived');
		await getDb().update(topics).set({ archived: false }).where(eq(topics.id, movies.id));
		expect(await all()).toEqual([]);
	});
});

describe('linking a film you already have', () => {
	it('keeps its name, ranking and note, and fills in the rest', async () => {
		const item = await typed('Sandy planet (the old one)', { year: '1980' });
		await saveRanking(getDb(), user.id, {
			itemId: item.id,
			bucket: 'liked',
			answers: [],
			note: 'Worms!'
		});

		const linked = await linkItem(getDb(), item.id, 103);

		expect(linked).toMatchObject({
			id: item.id,
			name: 'Sandy planet (the old one)',
			fields: { year: 1984, director: 'Bo Finch, Cy Wren' },
			sourceId: '103',
			posterPath: '/sand1984.jpg'
		});
		expect(await getDb().select().from(rankings)).toMatchObject([{ note: 'Worms!' }]);
	});

	it('keeps what was typed where TMDB has nothing', async () => {
		const item = await typed('Harbor', { year: '1999' });
		expect((await linkItem(getDb(), item.id, 104)).fields).toEqual({ year: 1999 });
	});

	it('says which item already is that film, and changes nothing', async () => {
		await added(101);
		const hand = await typed('Dunes');

		await expect(linkItem(getDb(), hand.id, 101)).rejects.toThrow('“Sand Planet”');

		expect(await getItem(getDb(), hand.id)).toEqual(hand);
	});

	it('refuses a second film on a linked item', async () => {
		const item = await added(101);
		await expect(linkItem(getDb(), item.id, 102)).rejects.toThrow('Unlink');
	});

	it('locks year and director, but not the name, until unlinked', async () => {
		const item = await added(101);
		const edit = (name: string, fields: Record<string, string>) =>
			updateItem(getDb(), item.id, { name, fields });

		await expect(edit('Sand Planet', { year: '1999' })).rejects.toThrow('TMDB');
		await expect(edit('Sand Planet', { director: '' })).rejects.toThrow('TMDB');
		expect(await edit('My Sand Planet', { year: '2021' })).toMatchObject({
			name: 'My Sand Planet',
			fields: { year: 2021, director: 'Ada Lark' }
		});

		const unlinked = await unlinkItem(getDb(), item.id);
		expect(unlinked).toMatchObject({
			source: null,
			sourceId: null,
			posterPath: null,
			originalTitle: null,
			refreshedAt: null
		});
		expect(unlinked.fields).toEqual({});
		expect((await edit('My Sand Planet', { year: '1999' })).fields.year).toBe(1999);
	});
});

describe('what TMDB supplied and what a person typed', () => {
	const day = 86_400_000;
	const later = (days: number) => new Date(Date.now() + days * day);
	const client = () => createTmdb({ baseUrl: tmdb.url, key: FAKE_KEY, pause: { until: 0 } });
	const edit = (id: string, fields: Record<string, string>) =>
		updateItem(getDb(), id, { name: 'Harbor', fields });
	const harbor = async () => {
		const item = await typed('Harbor', { year: '1999', director: 'Typed Person' });
		return linkItem(getDb(), item.id, 104);
	};
	const theirs = { year: 1999, director: 'Typed Person' };

	it('keeps typed values through linking, refreshing and the 175-day clearing', async () => {
		const item = await harbor();
		expect(item).toMatchObject({ fields: theirs, sourceFields: [] });

		await refreshFilms(getDb(), client(), later(151));
		expect((await getItem(getDb(), item.id)).fields).toEqual(theirs);
		await refreshFilms(getDb(), null, later(400));

		expect(await getItem(getDb(), item.id)).toMatchObject({
			source: null,
			sourceFields: null,
			fields: theirs
		});
	});

	it('leaves a field TMDB did not supply open to editing, and locks one it did', async () => {
		const item = await harbor();
		expect((await edit(item.id, { director: 'Someone Else' })).fields.director).toBe(
			'Someone Else'
		);

		tmdb.films[3]!.release_date = '2001-05-05';
		await refreshFilms(getDb(), client(), later(151));

		await expect(edit(item.id, { year: '1' })).rejects.toThrow('Release year comes from TMDB');
		expect((await edit(item.id, { director: 'A Third' })).fields).toEqual({
			year: 2001,
			director: 'A Third'
		});
	});

	it('replaces a typed value at linking when TMDB has one, and sets the typed one aside', async () => {
		const item = await typed('Planet', { year: '1980', director: 'Typed Person' });
		tmdb.films[0]!.directors = [];
		expect(await linkItem(getDb(), item.id, 101)).toMatchObject({
			fields: { year: 2021, director: 'Typed Person' },
			sourceFields: ['year']
		});

		await refreshFilms(getDb(), null, later(176));

		expect((await getItem(getDb(), item.id)).fields).toEqual({
			year: 1980,
			director: 'Typed Person'
		});
	});

	it('lets TMDB’s value win over a typed one when it turns up later', async () => {
		const item = await harbor();
		tmdb.films[3]!.directors = ['Di Moss'];

		await refreshFilms(getDb(), client(), later(151));

		expect(await getItem(getDb(), item.id)).toMatchObject({
			fields: { year: 1999, director: 'Di Moss' },
			sourceFields: ['director']
		});
		await expect(edit(item.id, { director: 'Typed Person' })).rejects.toThrow(
			'Director comes from TMDB'
		);
	});

	it('removes a value TMDB withdraws at the next refresh', async () => {
		const item = await added(101);
		expect(item.sourceFields).toEqual(['year', 'director']);
		tmdb.films[0]!.directors = [];

		await refreshFilms(getDb(), client(), later(151));

		expect(await getItem(getDb(), item.id)).toMatchObject({
			fields: { year: 2021 },
			sourceFields: ['year']
		});
	});

	it('takes what TMDB supplied with it when unlinked by hand', async () => {
		const item = await added(101);
		const unlinked = await unlinkItem(getDb(), item.id);
		expect(unlinked.fields).toEqual({});
		expect(unlinked.sourceFields).toBeNull();
	});
});

describe('what was typed, once TMDB’s value has taken its place', () => {
	const later = (days: number) => new Date(Date.now() + days * 86_400_000);
	const client = () => createTmdb({ baseUrl: tmdb.url, key: FAKE_KEY, pause: { until: 0 } });
	const fields = async (id: string) => (await getItem(getDb(), id)).fields;
	const right = { year: 2021, director: 'Ada Lark' };
	const own = { year: 1980, director: 'Typed Person' };

	it('comes back at 175 days, when it was the same as TMDB’s', async () => {
		const item = await typed('Sand Planet', { year: '2021', director: 'Ada Lark' });
		await linkItem(getDb(), item.id, 101);

		await refreshFilms(getDb(), null, later(176));

		expect(await getItem(getDb(), item.id)).toMatchObject({
			source: null,
			typedFields: null,
			fields: right
		});
	});

	it('comes back at 175 days, after refreshes, when TMDB’s was different', async () => {
		const item = await typed('Planet', { year: '1980', director: 'Typed Person' });
		expect(await linkItem(getDb(), item.id, 101)).toMatchObject({
			fields: right,
			typedFields: own
		});
		await refreshFilms(getDb(), client(), later(151));
		expect(await getItem(getDb(), item.id)).toMatchObject({ fields: right, typedFields: own });

		await refreshFilms(getDb(), null, later(400));

		expect(await fields(item.id)).toEqual(own);
	});

	it('comes back when TMDB withdraws its value, and can be edited again', async () => {
		const item = await typed('Planet', { director: 'Typed Person' });
		await linkItem(getDb(), item.id, 101);
		tmdb.films[0]!.directors = [];

		await refreshFilms(getDb(), client(), later(151));

		expect(await getItem(getDb(), item.id)).toMatchObject({
			fields: { year: 2021, director: 'Typed Person' },
			sourceFields: ['year'],
			typedFields: null
		});
		const edited = await updateItem(getDb(), item.id, {
			name: 'Planet',
			fields: { director: 'Edited' }
		});
		expect(edited.fields.director).toBe('Edited');
	});

	it('comes back on unlinking; where nothing was typed, the field is empty', async () => {
		const item = await typed('Planet', { director: 'Typed Person' });
		await linkItem(getDb(), item.id, 101);

		expect((await unlinkItem(getDb(), item.id)).fields).toEqual({ director: 'Typed Person' });
		expect(await getItem(getDb(), item.id)).toMatchObject({
			typedFields: null,
			sourceFields: null
		});
	});

	it('survives linking the wrong film, unlinking and linking another', async () => {
		const item = await typed('Planet', { year: '1980', director: 'Typed Person' });
		await linkItem(getDb(), item.id, 101);
		await unlinkItem(getDb(), item.id);
		// A film with neither.
		expect((await linkItem(getDb(), item.id, 104)).fields).toEqual(own);
		await unlinkItem(getDb(), item.id);
		await linkItem(getDb(), item.id, 103);

		await refreshFilms(getDb(), null, later(176));

		expect(await fields(item.id)).toEqual(own);
	});

	it('is kept while the name of the linked item is edited', async () => {
		const item = await typed('Planet', { year: '1980', director: 'Typed Person' });
		await linkItem(getDb(), item.id, 101);
		await updateItem(getDb(), item.id, { name: 'A better name', fields: {} });

		await refreshFilms(getDb(), null, later(176));

		expect(await getItem(getDb(), item.id)).toMatchObject({ name: 'A better name', fields: own });
	});
});

describe('GET /t/[slug]/suggest/source', () => {
	async function search(q: string, as: User | null = user, slug = 'movies') {
		const event = fakeEvent(`/t/${slug}/suggest/source?q=${encodeURIComponent(q)}`, { user: as });
		const result = await outcome(() =>
			(GET as (input: unknown) => Response)({ ...event, params: { slug } })
		);
		const response = result.data as Response;
		return response
			? { status: response.status, body: await response.json() }
			: { status: result.status, body: undefined };
	}

	it('needs a session, and a topic whose source is TMDB', async () => {
		expect((await search('sand', null)).status).toBe(401);
		expect((await search('sand', user, 'restaurants')).status).toBe(404);
		expect((await search('sand', user, 'nope')).status).toBe(404);
	});

	it('leaves out films the topic already has', async () => {
		await added(101);
		const { body } = await search('sand', await makeUser(getDb()));
		expect(body.problem).toBeNull();
		expect(body.results.map((r: { sourceId: string }) => r.sourceId)).toEqual(['102', '103']);
	});

	it('says so quietly when TMDB cannot answer', async () => {
		for (const [mode, said] of [
			['down', 'reached'],
			['refused', 'key'],
			['busy', 'busy']
		] as const) {
			tmdb.mode = mode;
			const { status, body } = await search('sand');
			expect(status).toBe(200);
			expect(body).toEqual({ results: [], problem: expect.stringContaining(said) });
		}
	});

	it('is quiet without a key, and asks nothing for one letter', async () => {
		expect((await search('s')).body).toEqual({ results: [], problem: null });
		await removeApiKey(getDb());
		expect((await search('sand')).body).toEqual({ results: [], problem: null });
		expect(tmdb.requests).toEqual([]);
		await saveApiKey(getDb(), FAKE_KEY);
	});

	it('allows each person 40 searches in 10 seconds', async () => {
		const person = await makeUser(getDb());
		for (let i = 0; i < 40; i++) expect((await search('sand', person)).status).toBe(200);
		expect((await search('sand', person)).status).toBe(429);
		expect((await search('sand', other)).status).toBe(200);
		expect(tmdb.requests).toHaveLength(41);
	});
});

describe('the add form with a film picked', () => {
	const submit = (form: Record<string, string>) =>
		outcome(() =>
			(addPage.actions.default as (e: unknown) => unknown)({
				...fakeEvent('/t/movies/add', { user, form }),
				params: { slug: 'movies' }
			})
		);

	it('adds it from the id alone, whatever else is sent', async () => {
		const result = await submit({
			sourceId: '101',
			name: 'Forged',
			'field.year': '1',
			intent: 'rank'
		});

		const [item] = await all();
		expect(item).toMatchObject({ name: 'Sand Planet', fields: { year: 2021 } });
		expect(result).toMatchObject({ status: 303, location: `/t/movies/rank/${item!.id}` });
	});

	it('asks, then links the one that was meant', async () => {
		const hand = await typed('Sand Planet');
		const asked = await submit({ sourceId: '101', name: 'sand', intent: 'want' });
		expect(asked.data).toMatchObject({ sourceId: '101', matches: [{ id: hand.id }] });

		const result = await submit({ sourceId: '101', linkTo: hand.id, intent: 'want' });

		expect(result).toMatchObject({ status: 303, location: '/t/movies?tab=want' });
		expect(await all()).toMatchObject([{ id: hand.id, sourceId: '101' }]);
		expect(await getDb().select().from(wants)).toMatchObject([{ itemId: hand.id }]);
	});

	it('keeps the form when TMDB cannot be reached', async () => {
		tmdb.mode = 'down';
		const result = await submit({ sourceId: '101', name: 'sand', intent: 'rank' });
		expect(result.status).toBe(400);
		expect(result.data).toMatchObject({ name: 'sand', message: expect.stringContaining('hand') });
	});
});

describe('saving for later while the item is deleted', () => {
	it('says there is no such item', async () => {
		const item = await typed('Short-lived');
		const sql = postgres(database.url, { max: 1 });
		const connection = await sql.reserve();
		try {
			await connection`begin`;
			await connection`delete from items where id = ${item.id}`;
			const saved = addWant(getDb(), user.id, item.id).then(
				() => 'saved',
				(error: unknown) => error
			);
			// Long enough for the save to reach the row the delete holds.
			await new Promise((resolve) => setTimeout(resolve, 500));
			await connection`commit`;

			const error = await saved;
			expect(error).toBeInstanceOf(NotFound);
			expect((error as Error).message).toBe('No such item.');
		} finally {
			connection.release();
			await sql.end();
		}
	});

	it('still deletes an item that was saved', async () => {
		const item = await typed('Kept a while');
		await addWant(getDb(), user.id, item.id);
		await deleteItem(getDb(), user, item.id);
		expect(await getDb().select().from(wants)).toEqual([]);
	});
});
