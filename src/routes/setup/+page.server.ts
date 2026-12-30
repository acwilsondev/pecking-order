import { error, redirect } from '@sveltejs/kit';
import { setSessionCookie } from '#lib/server/auth/cookie.ts';
import { createSession } from '#lib/server/auth/session.ts';
import { hasUsers, setupAdmin } from '#lib/server/auth/users.ts';
import { readConfig } from '#lib/server/config.ts';
import { getDb } from '#lib/server/db/app.ts';
import { attempt, text } from '#lib/server/http.ts';
import type { Actions, PageServerLoad } from './$types';

function requirePasswords() {
	if (!readConfig().passwordLogin) error(404, 'Not found');
}

export const load: PageServerLoad = async () => {
	requirePasswords();
	if (await hasUsers(getDb())) redirect(303, '/login');
};

export const actions: Actions = {
	default: async ({ request, cookies }) => {
		requirePasswords();
		const form = await request.formData();
		const username = text(form, 'username');
		const displayName = text(form, 'displayName');
		return attempt(
			async () => {
				const user = await setupAdmin(getDb(), {
					username,
					displayName,
					password: text(form, 'password')
				});
				if (!user) redirect(303, '/login');
				setSessionCookie(cookies, (await createSession(getDb(), user.id)).token);
				redirect(303, '/');
			},
			{ username, displayName }
		);
	}
};
