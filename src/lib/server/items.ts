import { and, asc, eq, ne, sql } from 'drizzle-orm';
import type { Db } from './db/index.ts';
import {
	items,
	rankings,
	wants,
	type FieldDef,
	type FieldValues,
	type Item,
	type User
} from './db/schema.ts';
import { fieldValue as storedValue, fromSource } from '../format.ts';
import { SOURCE_INFO } from '../sources.ts';
import { Forbidden, InputError, NotFound } from './errors.ts';
import { cleanText, isId } from './input.ts';
import { lockTopic, renumber } from './lists.ts';
import { assertOpen, assertStillOpen, getTopic } from './topics.ts';

export type RawFields = Record<string, string | number | undefined>;

/** What two names must share to be offered as the same thing. */
export function nameKey(name: string): string {
	return (
		name
			.normalize('NFKC')
			.trim()
			.replace(/\s+/g, ' ')
			// Phones type curly apostrophes; keyboards type straight ones.
			.replace(/[‘’]/g, "'")
			.toLowerCase()
	);
}

function fieldValue(def: FieldDef, text: string): string | number {
	const value = cleanText(text, def.label, 200);
	if (def.type === 'text') return value;
	const number = Number(value);
	if (!Number.isFinite(number)) throw new InputError(`${def.label} has to be a number.`);
	return number;
}

/**
 * Applies what was typed to the stored values. Values of removed fields stay, as does a value
 * left unchanged even when it no longer fits the field's type.
 */
function mergeFields(defs: FieldDef[], input: RawFields, stored: FieldValues = {}): FieldValues {
	const merged: FieldValues = { ...stored };
	for (const def of defs) {
		// Own properties only: a field may be called "constructor".
		const raw = Object.hasOwn(input, def.key) ? input[def.key] : undefined;
		if (raw === undefined) continue;
		const text = String(raw).trim();
		if (!text) delete merged[def.key];
		else if (String(storedValue(stored, def.key)) !== text) merged[def.key] = fieldValue(def, text);
	}
	return merged;
}

export async function getItem(db: Db, id: string): Promise<Item> {
	const [item] = isId(id) ? await db.select().from(items).where(eq(items.id, id)) : [];
	if (!item) throw new NotFound('No such item.');
	return item;
}

export function findExact(db: Db, topicId: string, name: string): Promise<Item[]> {
	return db
		.select()
		.from(items)
		.where(and(eq(items.topicId, topicId), eq(items.nameKey, nameKey(name))))
		.orderBy(asc(items.createdAt));
}

export async function createItem(
	db: Db,
	userId: string,
	input: { topicId: string; name: string; fields: RawFields; confirmedNew: boolean }
): Promise<{ kind: 'created'; item: Item } | { kind: 'exists'; matches: Item[] }> {
	const topic = await getTopic(db, input.topicId);
	assertOpen(topic);
	const name = cleanText(input.name, 'The name', 200);
	const key = nameKey(name);

	return db.transaction(async (tx) => {
		// Two adds of one name at once (a double tap) must not both see it as new.
		await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`item:${topic.id}:${key}`}))`);
		await assertStillOpen(tx, topic.id);
		// Read again now that it is held: its fields may have changed while we waited.
		const fields = mergeFields((await getTopic(tx, topic.id)).fields, input.fields);
		if (!input.confirmedNew) {
			const matches = await findExact(tx, topic.id, name);
			if (matches.length) return { kind: 'exists' as const, matches };
		}
		const [item] = await tx
			.insert(items)
			.values({ topicId: topic.id, name, nameKey: key, fields, createdBy: userId })
			.returning();
		return { kind: 'created' as const, item: item! };
	});
}

export async function updateItem(
	db: Db,
	id: string,
	input: { name: string; fields: RawFields }
): Promise<Item> {
	const item = await getItem(db, id);
	const topic = await getTopic(db, item.topicId);
	assertOpen(topic);
	const name = cleanText(input.name, 'The name', 200);
	return db.transaction(async (tx) => {
		await assertStillOpen(tx, topic.id);
		// Read again now that it is held: its fields may have changed while we waited.
		const { fields: defs } = await getTopic(tx, topic.id);
		// Held, so that a link or a refresh can't change the fields between reading and writing.
		const [stored] = await tx.select().from(items).where(eq(items.id, item.id)).for('update');
		if (!stored) throw new NotFound('No such item.');
		assertSourceFieldsKept(input.fields, stored);
		const fields = mergeFields(defs, input.fields, stored.fields);
		const [updated] = await tx
			.update(items)
			.set({ name, nameKey: nameKey(name), fields })
			.where(eq(items.id, item.id))
			.returning();
		return updated!;
	});
}

/** What the source supplied can't be edited: a refresh would overwrite it. */
function assertSourceFieldsKept(input: RawFields, stored: Item): void {
	const supplied = stored.sourceFields ?? [];
	for (const key of supplied) {
		const typed = Object.hasOwn(input, key) ? input[key] : undefined;
		if (typed === undefined) continue;
		if (String(typed).trim() !== String(storedValue(stored.fields, key) ?? '')) {
			const source = stored.source ?? 'tmdb';
			const thing = source === 'tmdb' ? 'film' : 'book';
			throw new InputError(
				`${fromSource(supplied, SOURCE_INFO[source].name)} Unlink the ${thing} to change it.`
			);
		}
	}
}

/** Whether somebody other than `userId` has ranked or saved the item. */
export async function usedByOthers(db: Db, itemId: string, userId: string): Promise<boolean> {
	const [ranked] = await db
		.select({ userId: rankings.userId })
		.from(rankings)
		.where(and(eq(rankings.itemId, itemId), ne(rankings.userId, userId)))
		.limit(1);
	const [saved] = await db
		.select({ userId: wants.userId })
		.from(wants)
		.where(and(eq(wants.itemId, itemId), ne(wants.userId, userId)))
		.limit(1);
	return Boolean(ranked ?? saved);
}

export async function deleteItem(db: Db, actor: User, id: string): Promise<void> {
	const item = await getItem(db, id);
	assertOpen(await getTopic(db, item.topicId));
	await db.transaction(async (tx) => {
		// Nobody's list in this topic moves while this item leaves all of them.
		await lockTopic(tx, item.topicId);
		await assertStillOpen(tx, item.topicId);
		// Holds off rankings of this item until the check and the delete are both done.
		await tx.select().from(items).where(eq(items.id, item.id)).for('update');
		if (!actor.isAdmin) {
			if (item.createdBy !== actor.id) {
				throw new Forbidden('Only the person who added it, or an admin, can delete this.');
			}
			if (await usedByOthers(tx, item.id, actor.id)) {
				throw new Forbidden(
					'Someone else has ranked or saved this, so only an admin can delete it.'
				);
			}
		}
		const ranked = await tx
			.select({ userId: rankings.userId, bucket: rankings.bucket })
			.from(rankings)
			.where(eq(rankings.itemId, item.id));
		await tx.delete(items).where(eq(items.id, item.id));
		for (const list of ranked) await renumber(tx, list.userId, item.topicId, list.bucket);
	});
}
