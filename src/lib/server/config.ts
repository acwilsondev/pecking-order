import { z } from 'zod';

const url = (name: string, protocol: RegExp) =>
	z.url({ protocol, error: `${name} is not a valid URL` });
const flag = z.enum(['true', 'false'], { error: 'PASSWORD_LOGIN must be true or false' });

const schema = z.object({
	DATABASE_URL: url('DATABASE_URL', /^postgres(ql)?$/),
	ORIGIN: url('ORIGIN', /^https?$/).optional(),
	PASSWORD_LOGIN: flag.optional(),
	OIDC_ISSUER: url('OIDC_ISSUER', /^https?$/).optional(),
	OIDC_CLIENT_ID: z.string().optional(),
	OIDC_CLIENT_SECRET: z.string().optional(),
	OIDC_NAME: z.string().default('SSO'),
	OIDC_ADMIN_GROUP: z.string().default('admins')
});

export type OidcConfig = {
	issuer: string;
	clientId: string;
	clientSecret: string;
	redirectUri: string;
	name: string;
	adminGroup: string;
};

export type Config = {
	databaseUrl: string;
	passwordLogin: boolean;
	secureCookies: boolean;
	oidc: OidcConfig | null;
};

/** Reads the environment. An empty variable counts as unset, as compose files pass those. */
export function readConfig(env: Record<string, string | undefined> = process.env): Config {
	const set = Object.fromEntries(Object.entries(env).filter(([, value]) => value));
	const result = schema.safeParse(set);
	if (!result.success) {
		// Only the messages: the values may be secrets.
		const problems = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
		throw new Error(`Bad configuration. ${problems.join('; ')}`);
	}
	const c = result.data;

	const provider = [c.OIDC_ISSUER, c.OIDC_CLIENT_ID, c.OIDC_CLIENT_SECRET];
	let oidc: OidcConfig | null = null;
	if (provider.some(Boolean)) {
		if (!c.OIDC_ISSUER || !c.OIDC_CLIENT_ID || !c.OIDC_CLIENT_SECRET) {
			throw new Error('Set all of OIDC_ISSUER, OIDC_CLIENT_ID and OIDC_CLIENT_SECRET, or none.');
		}
		if (!c.ORIGIN) throw new Error('Single sign-on needs ORIGIN, the address of this app.');
		oidc = {
			issuer: c.OIDC_ISSUER,
			clientId: c.OIDC_CLIENT_ID,
			clientSecret: c.OIDC_CLIENT_SECRET,
			redirectUri: new URL('/auth/callback', c.ORIGIN).toString(),
			name: c.OIDC_NAME,
			adminGroup: c.OIDC_ADMIN_GROUP
		};
	}

	const passwordLogin = c.PASSWORD_LOGIN ? c.PASSWORD_LOGIN === 'true' : !oidc;
	if (!passwordLogin && !oidc) {
		throw new Error('PASSWORD_LOGIN is false and no provider is set, so nobody could sign in.');
	}

	return {
		databaseUrl: c.DATABASE_URL,
		passwordLogin,
		secureCookies: c.ORIGIN?.startsWith('https:') ?? false,
		oidc
	};
}

/**
 * An https app sits behind a proxy. Without ADDRESS_HEADER it sees only the proxy's address,
 * so everyone shares one limit on failed sign-ins.
 */
export function proxyWarning(env: Record<string, string | undefined> = process.env): string | null {
	const { passwordLogin, secureCookies } = readConfig(env);
	if (!passwordLogin || !secureCookies || env.ADDRESS_HEADER) return null;
	return 'ADDRESS_HEADER is not set. Behind a reverse proxy, everyone then shares one limit on failed sign-ins, so one stranger can block them all. See "Behind a reverse proxy" in the README.';
}
