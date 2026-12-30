import { createHash, randomBytes } from 'node:crypto';
import { and, eq, lt, ne } from 'drizzle-orm';
import type { Db } from '../db/index.ts';
import { sessions, users, type User } from '../db/schema.ts';

export const SESSION_DAYS = 30;
const RENEW_BELOW_DAYS = 15;
const DAY = 86_400_000;

// Only the hash is stored, so reading the database gives nobody a session.
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const fromNow = (days: number) => new Date(Date.now() + days * DAY);

export async function createSession(
	db: Db,
	userId: string
): Promise<{ token: string; expiresAt: Date }> {
	const token = randomBytes(32).toString('base64url');
	const expiresAt = fromNow(SESSION_DAYS);
	await db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
	await db.insert(sessions).values({ tokenHash: hashToken(token), userId, expiresAt });
	return { token, expiresAt };
}

export async function validateSession(db: Db, token: string): Promise<User | null> {
	const tokenHash = hashToken(token);
	const [row] = await db
		.select({ user: users, expiresAt: sessions.expiresAt })
		.from(sessions)
		.innerJoin(users, eq(users.id, sessions.userId))
		.where(eq(sessions.tokenHash, tokenHash));
	if (!row || row.user.disabled || row.expiresAt <= new Date()) return null;
	if (row.expiresAt < fromNow(RENEW_BELOW_DAYS)) {
		await db
			.update(sessions)
			.set({ expiresAt: fromNow(SESSION_DAYS) })
			.where(eq(sessions.tokenHash, tokenHash));
	}
	return row.user;
}

export async function endSession(db: Db, token: string): Promise<void> {
	await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
}

/** Signs a user out everywhere, except the session holding `keepToken`. */
export async function endUserSessions(db: Db, userId: string, keepToken?: string): Promise<void> {
	await db
		.delete(sessions)
		.where(
			and(
				eq(sessions.userId, userId),
				keepToken ? ne(sessions.tokenHash, hashToken(keepToken)) : undefined
			)
		);
}
