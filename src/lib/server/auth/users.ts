import { and, asc, count, eq, ne, sql } from 'drizzle-orm';
import type { Db } from '../db/index.ts';
import { users, type User } from '../db/schema.ts';
import { RATING_DISPLAYS } from '../../ratings.ts';
import { InputError, NotFound } from '../errors.ts';
import { cleanText, isId } from '../input.ts';
import { hashPassword, verifyPassword } from './password.ts';
import { createLimiter } from './rate-limit.ts';
import { endUserSessions } from './session.ts';

export type NewUser = {
	username: string;
	displayName?: string;
	password: string;
	isAdmin?: boolean;
};

const MAX_USERNAME = 40;
const USERNAME = /^[\p{L}\p{N}._-]+$/u;

// Failures per username and address together, and per address across all names.
const perAccount = createLimiter({ max: 5 });
const perAddress = createLimiter({ max: 30 });
const NO_MATCH = "That username and password don't match.";
let dummyHash: Promise<string> | undefined;

export const usernameKey = (username: string) => username.normalize('NFKC').trim().toLowerCase();

function cleanUsername(username: string): string {
	const name = cleanText(usernameKey(username), 'The username', MAX_USERNAME);
	if (!USERNAME.test(name)) {
		throw new InputError('A username can use letters, numbers, dots, dashes and underscores.');
	}
	return name;
}

async function values(input: NewUser) {
	const username = cleanUsername(input.username);
	const displayName = cleanText(input.displayName, 'The display name', 60, { optional: true });
	return {
		username,
		displayName: displayName || username,
		passwordHash: await hashPassword(input.password)
	};
}

export async function hasUsers(db: Db): Promise<boolean> {
	const [row] = await db.select({ id: users.id }).from(users).limit(1);
	return Boolean(row);
}

export function listUsers(db: Db): Promise<User[]> {
	return db.select().from(users).orderBy(asc(users.username));
}

export async function getUser(db: Db, id: string): Promise<User> {
	const [user] = isId(id) ? await db.select().from(users).where(eq(users.id, id)) : [];
	if (!user) throw new NotFound('No such user.');
	return user;
}

export async function setRatingDisplay(db: Db, id: string, choice: string) {
	const ratingDisplay = RATING_DISPLAYS.find((known) => known === choice);
	if (!ratingDisplay) throw new InputError('Choose score or mood.');
	await db.update(users).set({ ratingDisplay }).where(eq(users.id, id));
	return ratingDisplay;
}

/** The first account. Returns null when there already is one. */
export async function setupAdmin(db: Db, input: NewUser): Promise<User | null> {
	const row = await values(input);
	return db.transaction(async (tx) => {
		await tx.execute(sql`select pg_advisory_xact_lock(hashtext('setup'))`);
		if (await hasUsers(tx)) return null;
		const [user] = await tx
			.insert(users)
			.values({ ...row, isAdmin: true })
			.returning();
		return user!;
	});
}

export async function createUser(db: Db, input: NewUser): Promise<User> {
	const row = await values(input);
	const [user] = await db
		.insert(users)
		.values({ ...row, isAdmin: input.isAdmin ?? false })
		.onConflictDoNothing({ target: users.username })
		.returning();
	if (!user) throw new InputError(`The username ${row.username} is taken.`);
	return user;
}

/** The stored form of a name typed at sign-in, or null when no account could have it. */
function lookupName(username: string): string | null {
	// Measured before anything else is done with it: it may be hundreds of kilobytes.
	if (username.length > 4 * MAX_USERNAME) return null;
	const key = usernameKey(username);
	return [...key].length <= MAX_USERNAME && USERNAME.test(key) ? key : null;
}

export async function signIn(
	db: Db,
	username: string,
	password: string,
	address: string
): Promise<User> {
	const key = lookupName(username);
	if (key === null) throw new InputError(NO_MATCH);

	const tooMany = new InputError('Too many tries. Wait 15 minutes and try again.');
	const account = `${address} ${key}`;
	if (!perAddress.attempt(address)) throw tooMany;
	if (!perAccount.attempt(account)) {
		// No password was checked, so it is not one of the address's failures.
		perAddress.refund(address);
		throw tooMany;
	}

	const [user] = await db.select().from(users).where(eq(users.username, key));
	// Check something either way, so the response time doesn't say whether the name exists.
	const hash = user?.passwordHash ?? (await (dummyHash ??= hashPassword('no such account')));
	const matches = await verifyPassword(hash, password);
	if (!user?.passwordHash || user.disabled || !matches) throw new InputError(NO_MATCH);
	perAccount.reset(account);
	perAddress.refund(address);
	return user;
}

export async function changePassword(
	db: Db,
	userId: string,
	current: string,
	next: string,
	keepToken: string
): Promise<void> {
	const user = await getUser(db, userId);
	if (!user.passwordHash || !(await verifyPassword(user.passwordHash, current))) {
		throw new InputError('Your current password is wrong.');
	}
	const passwordHash = await hashPassword(next);
	await db.update(users).set({ passwordHash }).where(eq(users.id, user.id));
	await endUserSessions(db, user.id, keepToken);
}

export async function resetPassword(db: Db, userId: string, password: string): Promise<void> {
	const user = await getUser(db, userId);
	if (user.oidcSubject) throw new InputError('This account signs in through your provider.');
	const passwordHash = await hashPassword(password);
	await db.update(users).set({ passwordHash }).where(eq(users.id, user.id));
	await endUserSessions(db, user.id);
}

/** Applies a change that takes admin rights away, unless nobody would be left with them. */
async function keepingAnAdmin(db: Db, id: string, change: Partial<User>): Promise<void> {
	await getUser(db, id);
	await db.transaction(async (tx) => {
		await tx.execute(sql`select pg_advisory_xact_lock(hashtext('admins'))`);
		const user = await getUser(tx, id);
		if (user.isAdmin && !user.disabled) {
			const [others] = await tx
				.select({ n: count() })
				.from(users)
				.where(and(eq(users.isAdmin, true), eq(users.disabled, false), ne(users.id, id)));
			if (!others?.n) throw new InputError('This is the last admin, so it has to stay one.');
		}
		await tx.update(users).set(change).where(eq(users.id, id));
	});
}

export async function setDisabled(db: Db, id: string, disabled: boolean): Promise<void> {
	if (disabled) {
		await keepingAnAdmin(db, id, { disabled });
		await endUserSessions(db, id);
	} else {
		await getUser(db, id);
		await db.update(users).set({ disabled }).where(eq(users.id, id));
	}
}

export async function setAdmin(db: Db, id: string, isAdmin: boolean): Promise<void> {
	if (isAdmin) {
		await getUser(db, id);
		await db.update(users).set({ isAdmin }).where(eq(users.id, id));
	} else {
		await keepingAnAdmin(db, id, { isAdmin });
	}
}
