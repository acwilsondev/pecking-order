/** Loading what topic pages share. */
import { error } from '@sveltejs/kit';
import type { Db } from './db/index.ts';
import type { Item, Topic } from './db/schema.ts';
import { found } from './http.ts';
import { getItem } from './items.ts';
import { findTopicBySlug } from './topics.ts';

export async function topicOr404(db: Db, slug: string): Promise<Topic> {
	const topic = await findTopicBySlug(db, slug);
	if (!topic) error(404, 'No such topic.');
	return topic;
}

/** An item, but only under its own topic's address. */
export async function itemOf(db: Db, topic: Topic, id: string): Promise<Item> {
	const item = await found(getItem(db, id));
	if (item.topicId !== topic.id) error(404, 'No such item.');
	return item;
}
