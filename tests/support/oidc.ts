/** A small OpenID Connect provider for tests: enough of the code flow, with PKCE checked. */
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export type Person = {
	sub: string;
	preferred_username?: string;
	name?: string;
	groups?: string[];
};

export const CLIENT = { id: 'pecking-order', secret: 'test-secret' };

type Grant = { person: Person; nonce: string; challenge: string; redirectUri: string };

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

export async function startProvider() {
	const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
	const codes = new Map<string, Grant>();
	const tokens = new Map<string, Person>();
	let issuer = '';

	const idToken = (grant: Grant) => {
		const now = Math.floor(Date.now() / 1000);
		const claims = {
			iss: issuer,
			sub: grant.person.sub,
			aud: CLIENT.id,
			iat: now,
			exp: now + 300,
			nonce: grant.nonce
		};
		const body = `${encode({ alg: 'RS256', kid: 'k' })}.${encode(claims)}`;
		return `${body}.${sign('RSA-SHA256', Buffer.from(body), privateKey).toString('base64url')}`;
	};

	const server = createServer((request, response) => {
		const send = (status: number, body: unknown) => {
			response.writeHead(status, { 'content-type': 'application/json' });
			response.end(JSON.stringify(body));
		};
		const path = new URL(request.url!, issuer).pathname;

		if (path === '/.well-known/openid-configuration') {
			return send(200, {
				issuer,
				authorization_endpoint: `${issuer}/authorize`,
				token_endpoint: `${issuer}/token`,
				userinfo_endpoint: `${issuer}/userinfo`,
				jwks_uri: `${issuer}/jwks`,
				response_types_supported: ['code'],
				subject_types_supported: ['public'],
				id_token_signing_alg_values_supported: ['RS256'],
				code_challenge_methods_supported: ['S256']
			});
		}
		if (path === '/jwks') {
			return send(200, { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k' }] });
		}
		if (path === '/userinfo') {
			const person = tokens.get(request.headers.authorization?.replace('Bearer ', '') ?? '');
			return person ? send(200, person) : send(401, { error: 'invalid_token' });
		}
		if (path === '/token') {
			let raw = '';
			request.on('data', (chunk) => (raw += chunk));
			request.on('end', () => {
				const form = new URLSearchParams(raw);
				const basic = Buffer.from(
					request.headers.authorization?.replace('Basic ', '') ?? '',
					'base64'
				).toString();
				const grant = codes.get(form.get('code') ?? '');
				codes.delete(form.get('code') ?? '');
				const challenge = createHash('sha256')
					.update(form.get('code_verifier') ?? '')
					.digest('base64url');
				if (decodeURIComponent(basic) !== `${CLIENT.id}:${CLIENT.secret}`) {
					return send(401, { error: 'invalid_client' });
				}
				if (
					!grant ||
					grant.challenge !== challenge ||
					grant.redirectUri !== form.get('redirect_uri')
				) {
					return send(400, { error: 'invalid_grant' });
				}
				const token = randomUUID();
				tokens.set(token, grant.person);
				return send(200, { access_token: token, token_type: 'bearer', id_token: idToken(grant) });
			});
			return;
		}
		send(404, { error: 'not_found' });
	});

	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

	return {
		issuer,
		/** Stands in for the person signing in: returns the URL the provider would send them to. */
		approve(authorizeUrl: string, person: Person): URL {
			const asked = new URL(authorizeUrl).searchParams;
			const code = randomUUID();
			codes.set(code, {
				person,
				nonce: asked.get('nonce')!,
				challenge: asked.get('code_challenge')!,
				redirectUri: asked.get('redirect_uri')!
			});
			const back = new URL(asked.get('redirect_uri')!);
			back.searchParams.set('code', code);
			back.searchParams.set('state', asked.get('state')!);
			return back;
		},
		close: () => new Promise((resolve) => server.close(resolve))
	};
}
