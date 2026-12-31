import { error, json } from '@sveltejs/kit';
import { getDb } from '#lib/server/db/app.ts';
import { topicOr404 } from '#lib/server/pages.ts';
import { ownSearches, ownSearchGate, suggestItems } from '#lib/server/suggest.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, params, url }) => {
	if (!locals.user) error(401, 'Sign in first.');
	const topic = await topicOr404(getDb(), params.slug);
	// Characters, not UTF-16 units, so an emoji is never cut in half.
	const query = [...(url.searchParams.get('q') ?? '')].slice(0, 200).join('');
	const { id } = locals.user;
	const results =
		query && ownSearches.attempt(id)
			? await ownSearchGate.run(id, () => suggestItems(getDb(), id, topic.id, query))
			: query
				? null
				: [];
	if (results) return json({ results });
	return json({ results: [], problem: 'Too many searches. Wait a few seconds.' }, { status: 429 });
};
