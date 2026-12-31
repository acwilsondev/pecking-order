import { redirect } from '@sveltejs/kit';
import { hasPairs } from '#lib/ranking/arena.ts';
import type { Bucket } from '#lib/ranking/engine.ts';
import { topicPath } from '#lib/paths.ts';
import { answerMatchup, arenaList, undoMatchup, type Winner } from '#lib/server/arena.ts';
import { getDb } from '#lib/server/db/app.ts';
import { InputError } from '#lib/server/errors.ts';
import { attempt, requireUser, text } from '#lib/server/http.ts';
import { topicOr404 } from '#lib/server/pages.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, params }) => {
	const user = requireUser(locals);
	const topic = await topicOr404(getDb(), params.slug);
	const list = await arenaList(getDb(), user.id, topic);
	if (topic.archived || !hasPairs(list)) redirect(303, topicPath(topic.slug));
	return {
		topic: { slug: topic.slug, name: topic.name, posters: topic.source === 'tmdb' },
		list
	};
};

export const actions: Actions = {
	answer: async ({ request, locals, params }) => {
		const user = requireUser(locals);
		const topic = await topicOr404(getDb(), params.slug);
		const form = await request.formData();
		return attempt(async () => {
			const result = await answerMatchup(getDb(), user.id, topic.id, {
				id: text(form, 'id'),
				bucket: text(form, 'bucket') as Bucket,
				higherId: text(form, 'higher'),
				lowerId: text(form, 'lower'),
				winner: text(form, 'winner') as Winner
			});
			return { ...result, list: await arenaList(getDb(), user.id, topic) };
		});
	},
	undo: async ({ request, locals, params }) => {
		const user = requireUser(locals);
		const topic = await topicOr404(getDb(), params.slug);
		const form = await request.formData();
		return attempt(async () => {
			let result: { kind: 'undone' | 'gone' } | { kind: 'refused'; message: string };
			try {
				result = await undoMatchup(getDb(), user.id, topic.id, text(form, 'id'));
			} catch (error) {
				// Said above the next pair, not on a page of its own.
				if (!(error instanceof InputError)) throw error;
				result = { kind: 'refused', message: error.message };
			}
			return { ...result, list: await arenaList(getDb(), user.id, topic) };
		});
	}
};
