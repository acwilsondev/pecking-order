import { getConnection, removeApiKey, saveApiKey } from '#lib/server/connections.ts';
import { getDb } from '#lib/server/db/app.ts';
import { attempt, requireAdmin, text } from '#lib/server/http.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	requireAdmin(locals);
	return { tmdb: await getConnection(getDb()) };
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
	remove: async ({ locals }) => {
		requireAdmin(locals);
		await removeApiKey(getDb());
		return { done: 'Removed the key.' };
	}
};
