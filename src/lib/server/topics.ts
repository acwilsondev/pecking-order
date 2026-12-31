import { asc, eq } from 'drizzle-orm';
import { getConnection } from './connections.ts';
import type { Db } from './db/index.ts';
import { topics, type FieldDef, type Topic } from './db/schema.ts';
import { InputError, NotFound } from './errors.ts';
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

/** The fields a film's details are kept in, under the topic's own field keys. */
export const SOURCE_FIELDS: FieldDef[] = [
	{ key: 'year', label: 'Year', type: 'number' },
	{ key: 'director', label: 'Director', type: 'text' }
];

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
function withSourceFields(fields: FieldDef[], turningOn: boolean): FieldDef[] {
	const missing = SOURCE_FIELDS.filter((wanted) => !fields.some((f) => f.key === wanted.key));
	if (!missing.length) return fields;
	if (!turningOn) {
		const names = missing.map((f) => f.label).join(' and ');
		throw new InputError(`${names} can’t be removed while the source is TMDB.`);
	}
	if (fields.length + missing.length > MAX_FIELDS) {
		throw new InputError(
			`TMDB needs fields for Year and Director, and a topic can have ${MAX_FIELDS} at most. Remove a field first.`
		);
	}
	for (const { label } of missing) {
		if (fields.some((f) => f.label.toLowerCase() === label.toLowerCase())) {
			throw new InputError(`TMDB needs its own ${label} field. Rename the one you have first.`);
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
		const turningOn = !existing?.source;
		if (turningOn && !(await getConnection(db))) {
			throw new InputError('Add a TMDB key under Admin → Connections first.');
		}
		values.fields = withSourceFields(values.fields, turningOn);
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

/** Turns TMDB on for a topic as it stands, with the same checks as saving it from its form. */
export async function useTmdb(db: Db, id: string): Promise<Topic> {
	const topic = await getTopic(db, id);
	assertOpen(topic);
	return saveTopic(db, { ...topic, source: 'tmdb' }, topic.id);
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
