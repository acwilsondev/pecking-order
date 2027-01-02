import { redirect } from '@sveltejs/kit';
import { BUCKETS, type Bucket } from '#lib/ranking/engine.ts';
import { subtitle } from '#lib/format.ts';
import { insidePath, topicPath } from '#lib/paths.ts';
import { getDb } from '#lib/server/db/app.ts';
import type { Item, Topic } from '#lib/server/db/schema.ts';
import { InputError } from '#lib/server/errors.ts';
import { attempt, requireUser, text } from '#lib/server/http.ts';
import { itemOf, topicOr404 } from '#lib/server/pages.ts';
import {
	bucketOrder,
	rankedList,
	saveRanking,
	updateRankingDetails,
	type Answer
} from '#lib/server/rankings.ts';
import type { Actions, PageServerLoad } from './$types';

const card = (topic: Topic, item: Item) => ({
	id: item.id,
	name: item.name,
	subtitle: subtitle(topic.fields, item.fields),
	posterPath: item.posterPath,
	source: item.source
});

export const load: PageServerLoad = async ({ locals, params, url }) => {
	const user = requireUser(locals);
	const topic = await topicOr404(getDb(), params.slug);
	if (topic.archived) redirect(303, topicPath(topic.slug));
	const item = await itemOf(getDb(), topic, params.itemId);
	const [liked, fine, disliked] = await Promise.all(
		BUCKETS.map(async (bucket) =>
			(await bucketOrder(getDb(), user.id, topic.id, bucket, item.id)).map((i) => card(topic, i))
		)
	);
	return {
		topic: { slug: topic.slug, name: topic.name, posters: Boolean(topic.source) },
		item: card(topic, item),
		// The list it was rated from, if a card sent them here.
		back: insidePath(url.searchParams.get('from')),
		orders: { liked: liked!, fine: fine!, disliked: disliked! }
	};
};

function parseAnswers(json: string): Answer[] {
	try {
		return JSON.parse(json) as Answer[];
	} catch {
		throw new InputError("Those answers don't make sense.");
	}
}

export const actions: Actions = {
	save: async ({ request, locals, params }) => {
		const user = requireUser(locals);
		const topic = await topicOr404(getDb(), params.slug);
		const item = await itemOf(getDb(), topic, params.itemId);
		const form = await request.formData();
		return attempt(async () => {
			const result = await saveRanking(getDb(), user.id, {
				itemId: item.id,
				bucket: text(form, 'bucket') as Bucket,
				answers: parseAnswers(text(form, 'answers'))
			});
			if (result.kind === 'stale') return { stale: true as const };
			const list = await rankedList(getDb(), user.id, topic.id);
			const entry = list.find((e) => e.item.id === item.id)!;
			return {
				placed: {
					rank: entry.rank,
					total: list.length,
					bucket: entry.bucket,
					score: entry.score,
					note: entry.note,
					doneOn: entry.doneOn
				}
			};
		});
	},
	details: async ({ request, locals, params }) => {
		const user = requireUser(locals);
		const form = await request.formData();
		return attempt(async () => {
			await updateRankingDetails(getDb(), user.id, params.itemId, {
				note: text(form, 'note'),
				doneOn: text(form, 'doneOn') || null
			});
			return { done: 'Saved.' };
		});
	}
};
