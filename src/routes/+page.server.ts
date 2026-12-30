import { count, eq } from 'drizzle-orm';
import { getDb } from '#lib/server/db/app.ts';
import { rankings } from '#lib/server/db/schema.ts';
import { requireUser } from '#lib/server/http.ts';
import { listTopics } from '#lib/server/topics.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const user = requireUser(locals);
	const counts = await getDb()
		.select({ topicId: rankings.topicId, n: count() })
		.from(rankings)
		.where(eq(rankings.userId, user.id))
		.groupBy(rankings.topicId);
	const ranked = new Map(counts.map((row) => [row.topicId, row.n]));
	return {
		topics: (await listTopics(getDb())).map((t) => ({
			slug: t.slug,
			name: t.name,
			icon: t.icon,
			ranked: ranked.get(t.id) ?? 0
		}))
	};
};
