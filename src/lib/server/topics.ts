import { createHash } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { getConnection } from './connections.ts';
import type { Db } from './db/index.ts';
import { items, topics, type FieldDef, type SourceId, type Topic } from './db/schema.ts';
import { InputError, NotFound } from './errors.ts';
import { SOURCES } from './sources.ts';
import { SOURCE_INFO } from '../sources.ts';
import { cleanText, isId } from './input.ts';

export type TopicInput = {
	name: string;
	icon: string;
	doneLabel: string;
	wantLabel: string;
	/** Fields that already exist carry their key; new ones get one from their label. */
	fields: { key?: string; label: string; type: FieldDef['type'] }[];
	/** Left out, the topic keeps the source it has. */
	source?: Topic['source'];
};

const MAX_FIELDS = 8;

const slugify = (text: string, fallback: string) =>
	text
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, '-')
		.replace(/^-+|-+$/g, '') || fallback;

function unused(base: string, taken: Set<string>): string {
	let candidate = base;
	for (let n = 2; taken.has(candidate); n++) candidate = `${base}-${n}`;
	return candidate;
}

export function listTopics(db: Db, opts: { includeArchived?: boolean } = {}): Promise<Topic[]> {
	return db
		.select()
		.from(topics)
		.where(opts.includeArchived ? undefined : eq(topics.archived, false))
		.orderBy(asc(topics.name));
}

export async function getTopic(db: Db, id: string): Promise<Topic> {
	const [topic] = isId(id) ? await db.select().from(topics).where(eq(topics.id, id)) : [];
	if (!topic) throw new NotFound('No such topic.');
	return topic;
}

export async function findTopicBySlug(db: Db, slug: string): Promise<Topic | undefined> {
	// Postgres refuses a NUL, and no slug has one.
	if (slug.includes('\u0000')) return undefined;
	const [topic] = await db.select().from(topics).where(eq(topics.slug, slug));
	return topic;
}

function cleanFields(input: TopicInput['fields'], existing: FieldDef[]): FieldDef[] {
	if (input.length > MAX_FIELDS) {
		throw new InputError(`A topic can have ${MAX_FIELDS} extra fields at most.`);
	}
	const known = new Set(existing.map((f) => f.key));
	const kept = new Set(input.map((f) => f.key).filter((key) => key && known.has(key)));
	const taken = new Set(kept as Set<string>);
	const labels = new Set<string>();

	return input.map((field) => {
		const label = cleanText(field.label, 'A field name', 40);
		if (labels.has(label.toLowerCase())) throw new InputError(`Two fields are called ${label}.`);
		labels.add(label.toLowerCase());
		if (field.type !== 'text' && field.type !== 'number') {
			throw new InputError('A field is either text or a number.');
		}
		let key = field.key && known.has(field.key) ? field.key : undefined;
		if (!key) {
			key = unused(slugify(label, 'field'), taken);
			taken.add(key);
		}
		return { key, label, type: field.type };
	});
}

/** A topic with a source keeps its source's fields; turning the source on adds them. */
function withSourceFields(fields: FieldDef[], source: SourceId, turningOn: boolean): FieldDef[] {
	const wanted = SOURCES[source].fields;
	const { name } = SOURCE_INFO[source];
	const missing = wanted.filter((field) => !fields.some((f) => f.key === field.key));
	if (!missing.length) return fields;
	if (!turningOn) {
		const names = missing.map((f) => f.label).join(' and ');
		throw new InputError(`Set the source to None first, then remove ${names}.`);
	}
	if (fields.length + missing.length > MAX_FIELDS) {
		const labels = wanted.map((f) => f.label).join(' and ');
		throw new InputError(
			`${name} needs fields for ${labels}, and a topic can have ${MAX_FIELDS} at most. Remove a field first.`
		);
	}
	for (const { label } of missing) {
		if (fields.some((f) => f.label.toLowerCase() === label.toLowerCase())) {
			throw new InputError(`${name} needs its own ${label} field. Rename the one you have first.`);
		}
	}
	return [...fields, ...missing];
}

export async function saveTopic(db: Db, input: TopicInput, id?: string): Promise<Topic> {
	const existing = id ? await getTopic(db, id) : undefined;
	const values = {
		name: cleanText(input.name, 'The name', 60),
		icon: cleanText(input.icon, 'The icon', 8),
		doneLabel: cleanText(input.doneLabel, 'The ranked list name', 40),
		wantLabel: cleanText(input.wantLabel, 'The want list name', 40),
		fields: cleanFields(input.fields, existing?.fields ?? []),
		source: input.source === undefined ? (existing?.source ?? null) : input.source
	};
	if (values.source) {
		const turningOn = existing?.source !== values.source;
		if (turningOn && values.source === 'tmdb' && !(await getConnection(db))) {
			throw new InputError('Add a TMDB key under Admin → Connections first.');
		}
		values.fields = withSourceFields(values.fields, values.source, turningOn);
	}

	if (existing) {
		const [updated] = await db
			.update(topics)
			.set(values)
			.where(eq(topics.id, existing.id))
			.returning();
		return updated!;
	}

	const taken = new Set((await db.select({ slug: topics.slug }).from(topics)).map((t) => t.slug));
	const [created] = await db
		.insert(topics)
		.values({ ...values, slug: unused(slugify(values.name, 'topic'), taken) })
		.returning();
	return created!;
}

/** What taking "turn on a source" back needs to know about how things were. */
export type TmdbUndo = {
	/** The keys of the fields that turning it on added. */
	added: string[];
	/** What items already held that the undo must not take for something done since. */
	had: string[];
};

/** A mark for each film linked in the topic, and for each value in one of those fields. */
async function held(db: Db, topicId: string, keys: string[]): Promise<string[]> {
	const rows = await db
		.select({ id: items.id, sourceId: items.sourceId, fields: items.fields })
		.from(items)
		.where(eq(items.topicId, topicId));
	const mark = (...parts: unknown[]) =>
		createHash('sha256').update(JSON.stringify(parts)).digest('base64url').slice(0, 16);
	return rows.flatMap(({ id, sourceId, fields }) => [
		...(sourceId ? [mark(id, 'linked', sourceId)] : []),
		...keys.filter((key) => Object.hasOwn(fields, key)).map((key) => mark(id, key, fields[key]))
	]);
}

/** The topic, held against every change to it and to its items until the transaction ends. */
async function lockedTopic(tx: Db, id: string): Promise<Topic> {
	if (isId(id)) await tx.select().from(topics).where(eq(topics.id, id)).for('update');
	return getTopic(tx, id);
}

/**
 * Turns TMDB on for a topic as it stands, with the same checks as saving it from its form.
 * `undo` is null when it was on already.
 */
export async function useSource(
	db: Db,
	id: string,
	source: SourceId
): Promise<{ topic: Topic; undo: TmdbUndo | null }> {
	return db.transaction(async (tx) => {
		const before = await lockedTopic(tx, id);
		assertOpen(before);
		const topic = await saveTopic(tx, { ...before, source }, before.id);
		if (before.source === source) return { topic, undo: null };
		const added = topic.fields
			.map((f) => f.key)
			.filter((key) => !before.fields.some((f) => f.key === key));
		return { topic, undo: { added, had: await held(tx, topic.id, added) } };
	});
}

/**
 * Turns TMDB off again and removes the fields that turning it on added. Refused, with nothing
 * changed, if anything has been typed or linked since that this would take away.
 */
export async function undoSource(
	db: Db,
	id: string,
	source: SourceId,
	undo: TmdbUndo
): Promise<Topic> {
	const name = SOURCE_INFO[source].name;
	return db.transaction(async (tx) => {
		const topic = await lockedTopic(tx, id);
		assertOpen(topic);
		if (topic.source !== source) throw new InputError(`${name} is already off for ${topic.name}.`);
		// It came back through the browser: only the source's own fields can have been added.
		if (!undo.added.every((key) => SOURCES[source].fields.some((f) => f.key === key))) {
			throw new InputError('That can’t be undone here. Change it under Topics.');
		}
		for (const wanted of SOURCES[source].fields.filter((f) => undo.added.includes(f.key))) {
			const now = topic.fields.find((f) => f.key === wanted.key);
			if (now?.label !== wanted.label || now.type !== wanted.type) {
				throw new InputError(
					`The fields of ${topic.name} have changed since, so nothing was undone. Change it under Topics.`
				);
			}
		}
		const had = new Set(undo.had);
		if ((await held(tx, topic.id, undo.added)).some((mark) => !had.has(mark))) {
			throw new InputError(
				`Something has been typed or linked in ${topic.name} since, so nothing was undone. You can change its source under Topics.`
			);
		}
		const [updated] = await tx
			.update(topics)
			.set({ source: null, fields: topic.fields.filter((f) => !undo.added.includes(f.key)) })
			.where(eq(topics.id, topic.id))
			.returning();
		return updated!;
	});
}

export async function setTopicArchived(db: Db, id: string, archived: boolean): Promise<void> {
	await getTopic(db, id);
	await db.update(topics).set({ archived }).where(eq(topics.id, id));
}

/**
 * The same check again, inside the transaction that writes. The row is locked against an
 * archive until that transaction ends; an archive already under way is waited for.
 */
export async function assertStillOpen(tx: Db, topicId: string): Promise<void> {
	const [topic] = await tx
		.select({ archived: topics.archived })
		.from(topics)
		.where(eq(topics.id, topicId))
		.for('share');
	assertOpen(topic ?? { archived: false });
}

/** Archived topics are read-only. */
export function assertOpen(topic: Pick<Topic, 'archived'>): void {
	if (topic.archived) throw new InputError('This topic is archived, so it can no longer change.');
}

export const useTmdb = (db: Db, id: string) => useSource(db, id, 'tmdb');
export const undoTmdb = (db: Db, id: string, undo: TmdbUndo) => undoSource(db, id, 'tmdb', undo);
