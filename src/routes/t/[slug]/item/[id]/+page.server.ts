import { redirect } from '@sveltejs/kit';
import { fullDate, TIME_ZONE_COOKIE, timeZoneOr } from '#lib/dates.ts';
import { topicPath } from '#lib/paths.ts';
import { getDb } from '#lib/server/db/app.ts';
import { canSearch, linkItem, searches, searchSource, unlinkItem } from '#lib/server/sourced.ts';
import { attempt, requireUser, text } from '#lib/server/http.ts';
import { deleteItem, updateItem, usedByOthers } from '#lib/server/items.ts';
import { itemOf, topicOr404 } from '#lib/server/pages.ts';
import {
	otherRankers,
	rankedList,
	removeRanking,
	undated,
	updateRankingDetails
} from '#lib/server/rankings.ts';
import { addWant, removeWant, wantList } from '#lib/server/wants.ts';
import type { SearchAnswer } from '#lib/server/sources.ts';
import { SOURCE_INFO } from '#lib/sources.ts';
import type { Actions, PageServerLoad, RequestEvent } from './$types';

export const load: PageServerLoad = async ({ cookies, locals, params }) => {
	const user = requireUser(locals);
	const db = getDb();
	const topic = await topicOr404(db, params.slug);
	const item = await itemOf(db, topic, params.id);
	const entryOf = async (userId: string) => {
		const list = await rankedList(db, userId, topic.id);
		const entry = list.find((e) => e.item.id === item.id);
		return entry && { ...entry, total: list.length };
	};
	const mine = await entryOf(user.id);
	const timeZone = timeZoneOr(cookies.get(TIME_ZONE_COOKIE));
	const others = await otherRankers(db, user.id, { itemId: item.id });
	const canDelete =
		user.isAdmin || (item.createdBy === user.id && !(await usedByOthers(db, item.id, user.id)));

	return {
		topic,
		item,
		mine: mine && { ...mine, lastRanked: fullDate(mine.rankedAt, timeZone) },
		timeZone,
		wanted: (await wantList(db, user.id, topic.id)).some((w) => w.id === item.id),
		others: await Promise.all(
			others.map(async (person) => ({ person, entry: undated((await entryOf(person.id))!) }))
		),
		canDelete,
		canFind: !item.source && (await canSearch(db, topic))
	};
};

/** The signed-in user, the form and the item an action is about. */
async function context({ locals, params, request }: RequestEvent) {
	const user = requireUser(locals);
	const topic = await topicOr404(getDb(), params.slug);
	const item = await itemOf(getDb(), topic, params.id);
	return { user, topic, item, form: await request.formData() };
}

export const actions: Actions = {
	note: async (event) => {
		const { user, item, form } = await context(event);
		return attempt(async () => {
			await updateRankingDetails(getDb(), user.id, item.id, {
				note: text(form, 'note'),
				doneOn: text(form, 'doneOn') || null
			});
			return { done: 'Saved.' };
		});
	},
	remove: async (event) => {
		const { user, item } = await context(event);
		return attempt(async () => {
			await removeRanking(getDb(), user.id, item.id);
			return { done: 'Removed from your list.' };
		});
	},
	want: async (event) => {
		const { user, item } = await context(event);
		return attempt(() => addWant(getDb(), user.id, item.id));
	},
	unwant: async (event) => {
		const { user, item } = await context(event);
		return attempt(() => removeWant(getDb(), user.id, item.id));
	},
	edit: async (event) => {
		const { topic, item, form } = await context(event);
		return attempt(async () => {
			await updateItem(getDb(), item.id, {
				name: text(form, 'name'),
				fields: Object.fromEntries(
					topic.fields
						.filter((def) => form.has(`field.${def.key}`))
						.map((def) => [def.key, text(form, `field.${def.key}`)])
				)
			});
			return { done: 'Saved.' };
		});
	},
	find: async (
		event
	): Promise<{ query: string; found: SearchAnswer['results']; problem: string | null }> => {
		const { user, topic, form } = await context(event);
		const query = text(form, 'query');
		if (!topic.source || !(await canSearch(getDb(), topic)))
			return { query, found: [], problem: null };
		if (!searches.attempt(user.id)) {
			return { query, found: [], problem: 'Too many searches. Wait a few seconds.' };
		}
		const { results, problem } = await searchSource(getDb(), topic.source, query, user.id);
		return { query, found: results, problem };
	},
	link: async (event) => {
		const { topic, item, form } = await context(event);
		return attempt(async () => {
			await linkItem(getDb(), item.id, text(form, 'sourceId'));
			return { done: `Linked to ${SOURCE_INFO[topic.source!].name}.` };
		});
	},
	unlink: async (event) => {
		const { item } = await context(event);
		return attempt(async () => {
			await unlinkItem(getDb(), item.id);
			return { done: `Unlinked from ${SOURCE_INFO[item.source ?? 'tmdb'].name}.` };
		});
	},
	delete: async (event) => {
		const { user, topic, item } = await context(event);
		return attempt(async () => {
			await deleteItem(getDb(), user, item.id);
			redirect(303, topicPath(topic.slug));
		});
	}
};
