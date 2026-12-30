import { SESSION_COOKIE } from '#lib/server/auth/cookie.ts';
import { changePassword } from '#lib/server/auth/users.ts';
import { getDb } from '#lib/server/db/app.ts';
import { attempt, requireUser, text } from '#lib/server/http.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => {
	const user = requireUser(locals);
	return {
		username: user.username,
		displayName: user.displayName,
		hasPassword: Boolean(user.passwordHash)
	};
};

export const actions: Actions = {
	default: async ({ request, locals, cookies }) => {
		const user = requireUser(locals);
		const form = await request.formData();
		return attempt(async () => {
			await changePassword(
				getDb(),
				user.id,
				text(form, 'current'),
				text(form, 'next'),
				cookies.get(SESSION_COOKIE) ?? ''
			);
			return { done: 'Password changed. Other devices have been signed out.' };
		});
	}
};
