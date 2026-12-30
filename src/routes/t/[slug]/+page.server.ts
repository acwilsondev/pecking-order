import { getDb } from '#lib/server/db/app.ts';
import { requireUser } from '#lib/server/http.ts';
import { topicOr404 } from '#lib/server/pages.ts';
import { rankedList } from '#lib/server/rankings.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, params }) => {
	const user = requireUser(locals);
	const topic = await topicOr404(getDb(), params.slug);
	return { topic, ranked: await rankedList(getDb(), user.id, topic.id) };
};
