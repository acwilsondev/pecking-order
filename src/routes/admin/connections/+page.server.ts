import { getConnection, removeApiKey, saveApiKey } from '#lib/server/connections.ts';
import { getDb } from '#lib/server/db/app.ts';
import { InputError } from '#lib/server/errors.ts';
import { attempt, requireAdmin, text } from '#lib/server/http.ts';
import { listTopics, undoTmdb, useTmdb } from '#lib/server/topics.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	requireAdmin(locals);
	const tmdb = await getConnection(getDb());
	const open = tmdb ? await listTopics(getDb()) : [];
	return {
		tmdb,
		/** Whether any open topic searches TMDB; without one, the key does nothing. */
		used: open.some((topic) => topic.source === 'tmdb'),
		offers: open.filter((topic) => !topic.source).map(({ id, name }) => ({ id, name }))
	};
};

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
		return attempt(async () => {
			const { topic, undo } = await useTmdb(getDb(), text(form, 'topic'));
			return {
				done: `${topic.name} now searches TMDB.`,
				undo: undo && { ...undo, topic: topic.id, name: topic.name }
			};
		});
	},
	undo: async ({ request, locals }) => {
		requireAdmin(locals);
		const form = await request.formData();
		return attempt(
			async () => {
				const topic = await undoTmdb(getDb(), text(form, 'topic'), {
					added: list(form, 'added'),
					had: list(form, 'had')
				});
				return { done: `TMDB is off for ${topic.name} again.` };
			},
			// A refusal points to where it can still be changed.
			{ topics: true }
		);
	},
	remove: async ({ locals }) => {
		requireAdmin(locals);
		await removeApiKey(getDb());
		return { done: 'Removed the key.' };
	}
};
