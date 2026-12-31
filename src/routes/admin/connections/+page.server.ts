import { getConnection, removeApiKey, saveApiKey } from '#lib/server/connections.ts';
import { getDb } from '#lib/server/db/app.ts';
import { attempt, requireAdmin, text } from '#lib/server/http.ts';
import { listTopics, useTmdb } from '#lib/server/topics.ts';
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
			const topic = await useTmdb(getDb(), text(form, 'topic'));
			return { done: `${topic.name} now searches TMDB.` };
		});
	},
	remove: async ({ locals }) => {
		requireAdmin(locals);
		await removeApiKey(getDb());
		return { done: 'Removed the key.' };
	}
};
