import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Db } from '#lib/server/db/index.ts';
import { topics, users, type Topic, type User } from '#lib/server/db/schema.ts';

export async function makeUser(db: Db, overrides: Partial<User> = {}): Promise<User> {
	const name = `u${randomUUID().slice(0, 8)}`;
	const [user] = await db
		.insert(users)
		.values({ username: name, displayName: name, ...overrides })
		.returning();
	return user!;
}

export async function starterTopic(db: Db, slug: 'restaurants' | 'movies'): Promise<Topic> {
	const [topic] = await db.select().from(topics).where(eq(topics.slug, slug));
	return topic!;
}
