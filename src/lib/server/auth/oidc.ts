import { eq, like, or, sql } from 'drizzle-orm';
import * as client from 'openid-client';
import type { OidcConfig } from '../config.ts';
import type { Db } from '../db/index.ts';
import { users, type User } from '../db/schema.ts';
import { usernameKey } from './users.ts';

const SCOPE = 'openid profile email groups';

/** What the browser has to bring back from the provider. */
export type Flow = { verifier: string; state: string; nonce: string };

export type Identity = {
	subject: string;
	username: string;
	displayName: string;
	groups: string[];
};

let provider: Promise<client.Configuration> | undefined;

export function resetProvider(): void {
	provider = undefined;
}

/** Fetched on first use, so the app starts while the provider is down. */
function discover(config: OidcConfig): Promise<client.Configuration> {
	const issuer = new URL(config.issuer);
	provider ??= client
		.discovery(issuer, config.clientId, undefined, client.ClientSecretBasic(config.clientSecret), {
			// Plain http is only used when the issuer is configured that way.
			execute: issuer.protocol === 'http:' ? [client.allowInsecureRequests] : [],
			timeout: 10
		})
		.catch((error: unknown) => {
			// Try again on the next sign-in.
			provider = undefined;
			throw error;
		});
	return provider;
}

export async function beginSignIn(config: OidcConfig): Promise<{ url: URL; flow: Flow }> {
	const flow = {
		verifier: client.randomPKCECodeVerifier(),
		state: client.randomState(),
		nonce: client.randomNonce()
	};
	const url = client.buildAuthorizationUrl(await discover(config), {
		redirect_uri: config.redirectUri,
		scope: SCOPE,
		state: flow.state,
		nonce: flow.nonce,
		code_challenge: await client.calculatePKCECodeChallenge(flow.verifier),
		code_challenge_method: 'S256'
	});
	return { url, flow };
}

const string = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

export async function finishSignIn(
	config: OidcConfig,
	query: string,
	flow: Flow
): Promise<Identity> {
	const provider = await discover(config);
	// The configured address, not the one the request arrived on: a proxy may sit in between.
	const callback = new URL(config.redirectUri);
	callback.search = query;
	const tokens = await client.authorizationCodeGrant(provider, callback, {
		pkceCodeVerifier: flow.verifier,
		expectedState: flow.state,
		expectedNonce: flow.nonce,
		idTokenExpected: true
	});
	const subject = tokens.claims()!.sub;
	const info = await client.fetchUserInfo(provider, tokens.access_token, subject);
	const username = string(info.preferred_username) || string(info.email).split('@')[0]!;
	return {
		subject,
		username,
		displayName: string(info.name) || username,
		groups: Array.isArray(info.groups) ? info.groups.filter((g) => typeof g === 'string') : []
	};
}

/**
 * The account for a provider identity, matched by subject only. A username that is already
 * taken gets a number: it never links to the account that has it.
 */
export async function userForIdentity(
	db: Db,
	identity: Identity,
	adminGroup: string
): Promise<User> {
	const isAdmin = identity.groups.includes(adminGroup);
	const base =
		[...usernameKey(identity.username).replace(/[^\p{L}\p{N}._-]+/gu, '-')].slice(0, 36).join('') ||
		'user';
	const displayName = [...(identity.displayName || base)].slice(0, 60).join('');

	return db.transaction(async (tx) => {
		await tx.execute(sql`select pg_advisory_xact_lock(hashtext('oidc-users'))`);
		const [known] = await tx
			.update(users)
			.set({ isAdmin, displayName })
			.where(eq(users.oidcSubject, identity.subject))
			.returning();
		if (known) return known;

		const pattern = `${base.replace(/[\\%_]/g, '\\$&')}-%`;
		const taken = new Set(
			(
				await tx
					.select({ username: users.username })
					.from(users)
					.where(or(eq(users.username, base), like(users.username, pattern)))
			).map((u) => u.username)
		);
		let username = base;
		for (let n = 2; taken.has(username); n++) username = `${base}-${n}`;

		const [created] = await tx
			.insert(users)
			.values({ username, displayName, oidcSubject: identity.subject, isAdmin })
			.returning();
		return created!;
	});
}
