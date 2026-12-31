import { error, fail } from '@sveltejs/kit';
import { rankedAgo, TIME_ZONE_COOKIE, timeZoneOr } from '#lib/dates.ts';
import { fieldValue } from '#lib/format.ts';
import type { FieldDef, Item } from '#lib/server/db/schema.ts';
import { compare } from '#lib/server/compare.ts';
import { getDb } from '#lib/server/db/app.ts';
import { NotFound } from '#lib/server/errors.ts';
import { attempt, requireUser, text } from '#lib/server/http.ts';
import { getItem } from '#lib/server/items.ts';
import { topicOr404 } from '#lib/server/pages.ts';
import {
	itemStates,
	otherRankers,
	rankedList,
	undated,
	type RankedEntry
} from '#lib/server/rankings.ts';
import { addWant, removeWant, wantList } from '#lib/server/wants.ts';
import type { Actions, PageServerLoad, RequestEvent } from './$types';

/** The filters for a list: one per extra field that has more than one value in it. */
function filters(defs: FieldDef[], items: Item[], query: URLSearchParams) {
	return defs.flatMap((def) => {
		const selected = query.get(`f.${def.key}`) ?? '';
		const values = new Set(
			items.map((item) => String(fieldValue(item.fields, def.key) ?? '')).filter((value) => value)
		);
		if (selected) values.add(selected);
		if (values.size < 2 && !selected) return [];
		return [
			{
				key: def.key,
				label: def.label,
				selected,
				values: [...values].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
			}
		];
	});
}

const matching = (item: Item, active: { key: string; selected: string }[]) =>
	active.every((f) => !f.selected || String(fieldValue(item.fields, f.key) ?? '') === f.selected);

/** Ways to order the ranked list besides by rank. */
const SORTS = {
	oldest: (a: RankedEntry, b: RankedEntry) => a.rankedAt.getTime() - b.rankedAt.getTime(),
	newest: (a: RankedEntry, b: RankedEntry) => b.rankedAt.getTime() - a.rankedAt.getTime()
};

export const load: PageServerLoad = async ({ cookies, locals, params, url }) => {
	const user = requireUser(locals);
	const db = getDb();
	const topic = await topicOr404(db, params.slug);
	const asked = url.searchParams.get('tab');
	const tab = asked === 'want' || asked === 'compare' ? asked : 'done';

	if (tab === 'compare') {
		const people = await otherRankers(db, user.id, { topicId: topic.id });
		const person = people.find((p) => p.id === url.searchParams.get('with'));
		const [theirs, shared] = person
			? await Promise.all([
					rankedList(db, person.id, topic.id),
					compare(db, user.id, person.id, topic.id)
				])
			: [[], []];
		const mine = await itemStates(
			db,
			user.id,
			theirs.map((entry) => entry.item.id)
		);
		return {
			topic,
			tab,
			people,
			person,
			mine: Object.fromEntries(mine),
			theirs: theirs.map(undated),
			shared: shared.map(({ item, a, b }) => ({ item, a: undated(a), b: undated(b) }))
		};
	}

	if (tab === 'want') {
		const all = await wantList(db, user.id, topic.id);
		const active = filters(topic.fields, all, url.searchParams);
		return {
			topic,
			tab,
			filters: active,
			total: all.length,
			wanted: all.filter((item) => matching(item, active))
		};
	}

	const all = await rankedList(db, user.id, topic.id);
	const active = filters(
		topic.fields,
		all.map((entry) => entry.item),
		url.searchParams
	);
	const order = url.searchParams.get('sort');
	const sort = order === 'oldest' || order === 'newest' ? order : '';
	const timeZone = timeZoneOr(cookies.get(TIME_ZONE_COOKIE));
	const now = new Date();
	const shown = all.filter((entry) => matching(entry.item, active));
	// Each keeps its rank and score; only the order on screen changes.
	if (sort) shown.sort(SORTS[sort]);
	return {
		topic,
		tab,
		filters: active,
		sort,
		timeZone,
		now,
		total: all.length,
		// Two in one group, whatever the filters show.
		arena: !topic.archived && new Set(all.map((entry) => entry.bucket)).size < all.length,
		ranked: shown.map((entry) => ({ ...entry, ago: rankedAgo(entry.rankedAt, now, timeZone) }))
	};
};

/** Saves an item for later from its card, or takes it off again. */
async function changeWant({ request, locals, params }: RequestEvent, change: typeof addWant) {
	const user = requireUser(locals);
	const topic = await topicOr404(getDb(), params.slug);
	const form = await request.formData();
	return attempt(async () => {
		try {
			const item = await getItem(getDb(), text(form, 'itemId'));
			if (item.topicId !== topic.id) error(404, 'No such item.');
			await change(getDb(), user.id, item.id);
		} catch (e) {
			// Said on the list itself, which is then shown without it.
			if (!(e instanceof NotFound)) throw e;
			return fail(404, { message: 'That has been deleted since this list was shown.' });
		}
	});
}

export const actions: Actions = {
	want: (event) => changeWant(event, addWant),
	unwant: (event) => changeWant(event, removeWant)
};
