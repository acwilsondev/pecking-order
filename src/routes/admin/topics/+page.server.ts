import { getConnection } from '#lib/server/connections.ts';
import { getDb } from '#lib/server/db/app.ts';
import { SOURCE_IDS } from '#lib/server/db/schema.ts';
import { attempt, requireAdmin, text } from '#lib/server/http.ts';
import { listTopics, saveTopic, setTopicArchived, type TopicInput } from '#lib/server/topics.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	requireAdmin(locals);
	return {
		topics: await listTopics(getDb(), { includeArchived: true }),
		tmdbReady: Boolean(await getConnection(getDb()))
	};
};

/** A field row marked for removal, or left blank, is no field. */
function topicInput(form: FormData): TopicInput {
	const fields: TopicInput['fields'] = [];
	for (let i = 0; form.has(`field.${i}.label`); i++) {
		const label = text(form, `field.${i}.label`);
		if (!label.trim() || form.has(`field.${i}.remove`)) continue;
		fields.push({
			key: text(form, `field.${i}.key`) || undefined,
			label,
			type: text(form, `field.${i}.type`) === 'number' ? 'number' : 'text'
		});
	}
	return {
		name: text(form, 'name'),
		icon: text(form, 'icon'),
		doneLabel: text(form, 'doneLabel'),
		wantLabel: text(form, 'wantLabel'),
		fields,
		source: form.has('source')
			? (SOURCE_IDS.find((id) => id === text(form, 'source')) ?? null)
			: undefined
	};
}

export const actions: Actions = {
	save: async ({ request, locals }) => {
		requireAdmin(locals);
		const form = await request.formData();
		const id = text(form, 'id') || undefined;
		return attempt(async () => {
			const topic = await saveTopic(getDb(), topicInput(form), id);
			return { done: id ? `Saved ${topic.name}.` : `Added ${topic.name}.` };
		});
	},
	archive: async ({ request, locals }) => {
		requireAdmin(locals);
		const form = await request.formData();
		return attempt(async () => {
			await setTopicArchived(getDb(), text(form, 'id'), text(form, 'value') === 'true');
			return { done: 'Saved.' };
		});
	}
};
