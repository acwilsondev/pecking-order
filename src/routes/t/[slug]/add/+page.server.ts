import { redirect } from '@sveltejs/kit';
import { subtitle } from '#lib/format.ts';
import { topicPath } from '#lib/paths.ts';
import { getDb } from '#lib/server/db/app.ts';
import type { Item, Topic } from '#lib/server/db/schema.ts';
import { addFromSource, canSearch, linkItem } from '#lib/server/sourced.ts';
import { attempt, requireUser, text } from '#lib/server/http.ts';
import { createItem } from '#lib/server/items.ts';
import { itemOf, topicOr404 } from '#lib/server/pages.ts';
import { rankedList } from '#lib/server/rankings.ts';
import { addWant } from '#lib/server/wants.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, params }) => {
	requireUser(locals);
	const topic = await topicOr404(getDb(), params.slug);
	if (topic.archived) redirect(303, topicPath(topic.slug));
	return { topic, searchable: await canSearch(getDb(), topic) };
};

const cards = (topic: Topic, matches: Item[]) =>
	matches.map((item) => ({
		id: item.id,
		name: item.name,
		subtitle: subtitle(topic.fields, item.fields),
		posterPath: item.posterPath,
		source: item.source
	}));

/** Where to go once the item is settled: rank it now, or keep it for later. */
async function proceed(userId: string, topic: Topic, itemId: string, intent: string) {
	if (intent !== 'want') redirect(303, topicPath(topic.slug, 'rank', itemId));
	const ranked = await rankedList(getDb(), userId, topic.id);
	if (ranked.some((entry) => entry.item.id === itemId)) {
		redirect(303, topicPath(topic.slug, 'item', itemId));
	}
	await addWant(getDb(), userId, itemId);
	redirect(303, `${topicPath(topic.slug)}?tab=want`);
}

export const actions: Actions = {
	default: async ({ request, locals, params }) => {
		const user = requireUser(locals);
		const topic = await topicOr404(getDb(), params.slug);
		const form = await request.formData();
		const name = text(form, 'name');
		const intent = text(form, 'intent');
		const fields = Object.fromEntries(
			topic.fields.map((def) => [def.key, text(form, `field.${def.key}`)])
		);
		const typed = { name, fields, intent, sourceId: null as string | null };

		// Back from "Is it this one?": the form again, with what was typed.
		if (form.has('back')) return { ...typed, matches: null };

		return attempt(async () => {
			const sourceId = text(form, 'sourceId');
			if (sourceId) {
				// The browser sends which one; what it is comes from the source.
				const linkTo = text(form, 'linkTo');
				if (linkTo) {
					const item = await itemOf(getDb(), topic, linkTo);
					await linkItem(getDb(), item.id, sourceId);
					return proceed(user.id, topic, item.id, intent);
				}
				const result = await addFromSource(getDb(), user.id, topic.id, sourceId, {
					confirmedNew: form.has('confirmedNew')
				});
				if (result.kind !== 'ask') return proceed(user.id, topic, result.item.id, intent);
				return { ...typed, sourceId, matches: cards(topic, result.matches) };
			}

			const chosen = text(form, 'itemId');
			if (chosen) {
				const item = await itemOf(getDb(), topic, chosen);
				return proceed(user.id, topic, item.id, intent);
			}
			const result = await createItem(getDb(), user.id, {
				topicId: topic.id,
				name,
				fields,
				confirmedNew: form.has('confirmedNew')
			});
			if (result.kind === 'created') return proceed(user.id, topic, result.item.id, intent);
			return { ...typed, matches: cards(topic, result.matches) };
		}, typed);
	}
};
