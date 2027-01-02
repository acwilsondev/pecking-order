import { error, json } from '@sveltejs/kit';
import { getDb } from '#lib/server/db/app.ts';
import { canSearch, linkedIds, searches, searchFilms } from '#lib/server/sourced.ts';
import { topicOr404 } from '#lib/server/pages.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, params, url }) => {
	if (!locals.user) error(401, 'Sign in first.');
	const db = getDb();
	const topic = await topicOr404(db, params.slug);
	if (topic.source !== 'tmdb') error(404, 'This topic has no films to search.');
	// Without a key there is nothing to ask and nothing to report.
	if (!(await canSearch(db, topic))) return json({ results: [], problem: null });
	const query = url.searchParams.get('q') ?? '';
	if (query.trim().length >= 2 && !searches.attempt(locals.user.id)) {
		return json(
			{ results: [], problem: 'Too many searches. Wait a few seconds.' },
			{ status: 429 }
		);
	}
	const { results, problem } = await searchFilms(db, query);
	const taken = await linkedIds(db, topic.id, 'tmdb');
	return json({ results: results.filter((film) => !taken.has(`${film.tmdbId}`)), problem });
};
