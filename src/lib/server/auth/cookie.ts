import type { Cookies } from '@sveltejs/kit';
import { readConfig } from '../config.ts';
import { SESSION_DAYS } from './session.ts';

export const SESSION_COOKIE = 'session';

const options = () => ({
	path: '/',
	httpOnly: true,
	sameSite: 'lax' as const,
	secure: readConfig().secureCookies
});

export function setSessionCookie(cookies: Cookies, token: string): void {
	cookies.set(SESSION_COOKIE, token, { ...options(), maxAge: SESSION_DAYS * 86_400 });
}

export function clearSessionCookie(cookies: Cookies): void {
	cookies.delete(SESSION_COOKIE, options());
}
