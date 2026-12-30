import { describe, expect, it } from 'vitest';
import { proxyWarning, readConfig } from './config.ts';

const base = { DATABASE_URL: 'postgres://u:p@localhost:5432/db' };
const oidc = {
	OIDC_ISSUER: 'https://auth.example.com',
	OIDC_CLIENT_ID: 'pecking-order',
	OIDC_CLIENT_SECRET: 'placeholder',
	ORIGIN: 'https://rank.example.com'
};

describe('configuration', () => {
	it('uses passwords when no provider is configured', () => {
		expect(readConfig({ ...base, OIDC_ISSUER: '' })).toMatchObject({
			passwordLogin: true,
			oidc: null,
			secureCookies: false
		});
	});

	it('turns passwords off with a provider, unless asked to keep them', () => {
		expect(readConfig({ ...base, ...oidc })).toMatchObject({
			passwordLogin: false,
			secureCookies: true,
			oidc: { name: 'SSO', adminGroup: 'admins' }
		});
		expect(readConfig({ ...base, ...oidc, PASSWORD_LOGIN: 'true' }).passwordLogin).toBe(true);
	});

	const live = { ...base, ORIGIN: 'https://rank.example.com' };

	it('warns when an https app with passwords has no address header', () => {
		expect(proxyWarning(live)).toMatch(/ADDRESS_HEADER/);
		expect(proxyWarning({ ...live, ADDRESS_HEADER: '' })).toMatch(/ADDRESS_HEADER/);
	});

	it.each([
		['the address header is set', { ...live, ADDRESS_HEADER: 'x-forwarded-for' }],
		['the app is on plain http', { ...base, ORIGIN: 'http://localhost:3000' }],
		['there is no ORIGIN', base],
		['passwords are off', { ...base, ...oidc }]
	])('does not warn when %s', (_, env) => {
		expect(proxyWarning(env)).toBeNull();
	});

	it.each([
		['no database', {}],
		['half a provider', { ...base, OIDC_ISSUER: oidc.OIDC_ISSUER }],
		['a provider without ORIGIN', { ...base, ...oidc, ORIGIN: '' }],
		['no way to sign in', { ...base, PASSWORD_LOGIN: 'false' }],
		['a PASSWORD_LOGIN that is not true or false', { ...base, PASSWORD_LOGIN: 'yes' }]
	])('rejects %s', (_, env) => {
		expect(() => readConfig(env)).toThrow();
	});
});
