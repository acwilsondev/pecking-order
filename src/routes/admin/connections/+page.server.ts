import {
	getConnection,
	getContact,
	removeApiKey,
	saveApiKey,
	saveContact
} from '#lib/server/connections.ts';
import { getDb } from '#lib/server/db/app.ts';
import { SOURCE_IDS } from '#lib/server/db/schema.ts';
import { InputError } from '#lib/server/errors.ts';
import { attempt, requireAdmin, text } from '#lib/server/http.ts';
import { SOURCE_INFO } from '#lib/sources.ts';
import { listTopics, undoSource, useSource } from '#lib/server/topics.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	requireAdmin(locals);
	const tmdb = await getConnection(getDb());
	const open = await listTopics(getDb());
	const without = open.filter((topic) => !topic.source).map(({ id, name }) => ({ id, name }));
	return {
		tmdb,
		/** Whether any open topic searches TMDB; without one, the key does nothing. */
		used: open.some((topic) => topic.source === 'tmdb'),
		/** Topics TMDB can be turned on for. */
		offers: tmdb ? without : [],
		bookOffers: without,
		contact: await getContact(getDb())
	};
};

const sourceOf = (form: FormData) => SOURCE_IDS.find((id) => id === text(form, 'source')) ?? 'tmdb';

/** A list of words, sent back by the Undo button. */
function list(form: FormData, name: string): string[] {
	try {
		const value: unknown = JSON.parse(text(form, name));
		if (Array.isArray(value) && value.every((word) => typeof word === 'string')) return value;
	} catch {
		// Said below.
	}
	throw new InputError('That can’t be undone here. Change it under Topics.');
}

export const actions: Actions = {
	save: async ({ request, locals }) => {
		requireAdmin(locals);
		const form = await request.formData();
		return attempt(async () => {
			await saveApiKey(getDb(), text(form, 'key'));
			return { done: 'Connected.' };
		});
	},
	use: async ({ request, locals }) => {
		requireAdmin(locals);
		const form = await request.formData();
		const source = sourceOf(form);
		return attempt(async () => {
			const { topic, undo } = await useSource(getDb(), text(form, 'topic'), source);
			return {
				done: `${topic.name} now searches ${SOURCE_INFO[source].name}.`,
				undo: undo && { ...undo, source, topic: topic.id, name: topic.name }
			};
		});
	},
	undo: async ({ request, locals }) => {
		requireAdmin(locals);
		const form = await request.formData();
		const source = sourceOf(form);
		return attempt(
			async () => {
				const topic = await undoSource(getDb(), text(form, 'topic'), source, {
					added: list(form, 'added'),
					had: list(form, 'had')
				});
				return { done: `${SOURCE_INFO[source].name} is off for ${topic.name} again.` };
			},
			// A refusal points to where it can still be changed.
			{ topics: true }
		);
	},
	contact: async ({ request, locals }) => {
		requireAdmin(locals);
		const form = await request.formData();
		return attempt(async () => {
			await saveContact(getDb(), text(form, 'contact'));
			return { done: 'Saved.' };
		});
	},
	remove: async ({ locals }) => {
		requireAdmin(locals);
		await removeApiKey(getDb());
		return { done: 'Removed the key.' };
	}
};
