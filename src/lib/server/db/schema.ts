import {
	boolean,
	date,
	index,
	integer,
	jsonb,
	pgEnum,
	pgTable,
	primaryKey,
	text,
	timestamp,
	unique,
	uuid
} from 'drizzle-orm/pg-core';
import { RATING_DISPLAYS } from '../../ratings.ts';

export type FieldDef = { key: string; label: string; type: 'text' | 'number' };
export type FieldValues = Record<string, string | number>;

const id = () => uuid('id').primaryKey().defaultRandom();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const bucketEnum = pgEnum('bucket', ['liked', 'fine', 'disliked']);
export const resultEnum = pgEnum('result', ['new', 'existing', 'tie']);

/** What an arena answer changed. Its matchup holds the lower of the pair as `itemId`. */
export type ArenaRecord = {
	topicId: string;
	bucket: 'liked' | 'fine' | 'disliked';
	/** The lower item's position in its group before and after the answer. */
	from: number;
	to: number;
	/** Each item's ranking date before the answer, as the database writes it. */
	rankedAt: { item: string; opponent: string };
	/** The list right after the answer: it can be taken back only while it is still so. */
	after: string;
	/** The move as it was told, by rank across the whole list. */
	move: { from: number; to: number } | null;
};

export const users = pgTable('users', {
	id: id(),
	username: text('username').notNull().unique(),
	displayName: text('display_name').notNull(),
	passwordHash: text('password_hash'),
	oidcSubject: text('oidc_subject').unique(),
	isAdmin: boolean('is_admin').notNull().default(false),
	disabled: boolean('disabled').notNull().default(false),
	/** How this person sees ratings. It changes nothing but their own screens. */
	ratingDisplay: text('rating_display', { enum: RATING_DISPLAYS }).notNull().default('score'),
	createdAt: createdAt()
});

export const sessions = pgTable('sessions', {
	tokenHash: text('token_hash').primaryKey(),
	userId: uuid('user_id')
		.notNull()
		.references(() => users.id, { onDelete: 'cascade' }),
	expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
	createdAt: createdAt()
});

export const SOURCE_IDS = ['tmdb', 'openlibrary'] as const;
export type SourceId = (typeof SOURCE_IDS)[number];

export const topics = pgTable('topics', {
	id: id(),
	slug: text('slug').notNull().unique(),
	name: text('name').notNull(),
	icon: text('icon').notNull(),
	doneLabel: text('done_label').notNull(),
	wantLabel: text('want_label').notNull(),
	fields: jsonb('fields').$type<FieldDef[]>().notNull().default([]),
	archived: boolean('archived').notNull().default(false),
	/** Where new items can come from, besides typing them. */
	source: text('source', { enum: SOURCE_IDS }),
	createdAt: createdAt()
});

export const connections = pgTable('connections', {
	provider: text('provider').primaryKey(),
	apiKey: text('api_key'),
	/** Who runs the app, for a service that asks. Only Open Library's row has one. */
	contact: text('contact'),
	status: text('status', { enum: ['ok', 'refused', 'unreachable'] }).notNull(),
	checkedAt: timestamp('checked_at', { withTimezone: true }),
	updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

export const items = pgTable(
	'items',
	{
		id: id(),
		topicId: uuid('topic_id')
			.notNull()
			.references(() => topics.id),
		name: text('name').notNull(),
		nameKey: text('name_key').notNull(),
		fields: jsonb('fields').$type<FieldValues>().notNull().default({}),
		createdBy: uuid('created_by')
			.notNull()
			.references(() => users.id),
		createdAt: createdAt(),
		/** Set while the item is linked to a film or the like elsewhere. */
		source: text('source', { enum: SOURCE_IDS }),
		sourceId: text('source_id'),
		posterPath: text('poster_path'),
		originalTitle: text('original_title'),
		refreshedAt: timestamp('refreshed_at', { withTimezone: true }),
		/** Which extra fields hold what the source supplied; the others are a person's. */
		sourceFields: text('source_fields').array(),
		/** What a person had typed in a field TMDB's value has taken over, to be put back. */
		typedFields: jsonb('typed_fields').$type<FieldValues>()
	},
	(t) => [
		index('items_topic_name_key').on(t.topicId, t.nameKey),
		unique('items_topic_source').on(t.topicId, t.source, t.sourceId)
	]
);

const itemId = (column = 'item_id') =>
	uuid(column)
		.notNull()
		.references(() => items.id, { onDelete: 'cascade' });
const userId = () =>
	uuid('user_id')
		.notNull()
		.references(() => users.id, { onDelete: 'cascade' });

export const rankings = pgTable(
	'rankings',
	{
		id: id(),
		userId: userId(),
		topicId: uuid('topic_id')
			.notNull()
			.references(() => topics.id),
		itemId: itemId(),
		bucket: bucketEnum('bucket').notNull(),
		position: integer('position').notNull(),
		note: text('note').notNull().default(''),
		doneOn: date('done_on', { mode: 'string' }),
		createdAt: createdAt(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
		/**
		 * When it was last placed by ranking it. The default also dates the rankings an older image
		 * saves after a roll back.
		 */
		rankedAt: timestamp('ranked_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [
		unique('rankings_user_item').on(t.userId, t.itemId),
		index('rankings_user_topic').on(t.userId, t.topicId, t.bucket, t.position)
	]
);

export const wants = pgTable(
	'wants',
	{ userId: userId(), itemId: itemId(), createdAt: createdAt() },
	(t) => [primaryKey({ columns: [t.userId, t.itemId] })]
);

export const matchups = pgTable('matchups', {
	id: id(),
	userId: userId(),
	itemId: itemId(),
	opponentId: itemId('opponent_id'),
	result: resultEnum('result').notNull(),
	createdAt: createdAt(),
	/** Set on an answer from the "You sure?" arena: what taking it back needs. */
	arena: jsonb('arena').$type<ArenaRecord>()
});

export type User = typeof users.$inferSelect;
export type Topic = typeof topics.$inferSelect;
export type Item = typeof items.$inferSelect;
export type Ranking = typeof rankings.$inferSelect;
