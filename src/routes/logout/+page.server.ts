import { redirect } from '@sveltejs/kit';
import { clearSessionCookie, SESSION_COOKIE } from '#lib/server/auth/cookie.ts';
import { endSession } from '#lib/server/auth/session.ts';
import { getDb } from '#lib/server/db/app.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = () => redirect(303, '/account');

export const actions: Actions = {
	default: async ({ cookies }) => {
		const token = cookies.get(SESSION_COOKIE);
		if (token) await endSession(getDb(), token);
		clearSessionCookie(cookies);
		redirect(303, '/login');
	}
};
