import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getContact, saveContact } from '#lib/server/connections.ts';
import { closeDb, getDb } from '#lib/server/db/app.ts';
import type { Topic, User } from '#lib/server/db/schema.ts';
import { InputError } from '#lib/server/errors.ts';
import { createItem, updateItem } from '#lib/server/items.ts';
import { addFromSource, linkItem, unlinkItem } from '#lib/server/sourced.ts';
import { saveTopic, undoSource, useSource } from '#lib/server/topics.ts';
import { GET } from '../../src/routes/t/[slug]/suggest/source/+server';
import { fakeEvent, outcome } from '../support/event';
import { makeUser } from '../support/factories';
import { startFakeOpenLibrary, type FakeOpenLibrary } from '../support/openlibrary';
import { testDb } from '../support/pg';

let database: Awaited<ReturnType<typeof testDb>>;
let library: FakeOpenLibrary;
let user: User;
let books: Topic;

beforeAll(async () => {
	database = await testDb();
	library = await startFakeOpenLibrary();
	process.env.DATABASE_URL = database.url;
	vi.stubEnv('OPENLIBRARY_TEST_BASE_URL', library.url);
	user = await makeUser(getDb(), { isAdmin: true });
	books = await saveTopic(getDb(), {
		name: 'Books',
		icon: '📚',
		doneLabel: 'Read',
		wantLabel: 'To read',
		fields: [],
		source: 'openlibrary'
	});
});
afterAll(async () => {
	vi.unstubAllEnvs();
	await closeDb();
	await database.close();
	await library.close();
});

async function search(q: string) {
	const event = fakeEvent(`/t/books/suggest/source?q=${encodeURIComponent(q)}`, { user });
	const result = await outcome(() =>
		(GET as (input: unknown) => Response)({ ...event, params: { slug: 'books' } })
	);
	return (result.data as Response).json();
}

describe('books', () => {
	it('asks nothing for fewer than three characters', async () => {
		expect(await search('sa')).toEqual({ results: [], problem: null });
		expect(library.requests).toEqual([]);
		expect((await search('salt')).results[0]).toMatchObject({
			sourceId: 'OL1W',
			line: 'Ida Vale · 1965'
		});
	});

	it('adds a book with its author, year and cover, and locks them', async () => {
		const added = await addFromSource(getDb(), user.id, books.id, 'OL1W');
		expect(added).toMatchObject({
			kind: 'created',
			item: {
				name: 'Salt Orchard',
				source: 'openlibrary',
				posterPath: '11',
				fields: { author: 'Ida Vale', year: 1965 }
			}
		});
		const item = (added as { item: { id: string } }).item;
		await expect(
			updateItem(getDb(), item.id, { name: 'Salt Orchard', fields: { author: 'Someone' } })
		).rejects.toThrow('come from Open Library. Unlink the book');
	});

	it('links a hand-typed book and puts back what was typed on unlinking', async () => {
		const made = await createItem(getDb(), user.id, {
			topicId: books.id,
			name: 'Ferry',
			fields: { author: 'My Guess' },
			confirmedNew: false
		});
		const { item } = made as { item: { id: string } };
		await expect(linkItem(getDb(), item.id, 'OL1W')).rejects.toThrow('That book is already on');
		expect((await linkItem(getDb(), item.id, 'OL3W')).fields).toEqual({ author: 'My Guess' });
		expect((await unlinkItem(getDb(), item.id)).fields).toEqual({ author: 'My Guess' });
		await expect(linkItem(getDb(), item.id, 'OL9W')).rejects.toThrow(InputError);
	});

	it('sends the contact email once there is one, and refuses a bad one', async () => {
		await expect(saveContact(getDb(), 'a@b.co\r\nX-Evil: 1')).rejects.toThrow(InputError);
		await saveContact(getDb(), ' me@example.org ');
		expect(await getContact(getDb())).toBe('me@example.org');
		await addFromSource(getDb(), user.id, books.id, 'OL2W');
		expect(library.requests.at(-1)!.agent).toBe('PeckingOrder (me@example.org)');
		await saveContact(getDb(), '');
		expect(await getContact(getDb())).toBeNull();
	});

	it('can be turned on for a topic and undone', async () => {
		const made = await saveTopic(getDb(), {
			name: 'Novels',
			icon: '📕',
			doneLabel: 'Read',
			wantLabel: 'To read',
			fields: []
		});
		const { undo } = await useSource(getDb(), made.id, 'openlibrary');
		const back = await undoSource(getDb(), made.id, 'openlibrary', undo!);
		expect(back).toMatchObject({ source: null, fields: [] });
	});
});
