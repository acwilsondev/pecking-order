import {
	createUser,
	listUsers,
	resetPassword,
	setAdmin,
	setDisabled
} from '#lib/server/auth/users.ts';
import { readConfig } from '#lib/server/config.ts';
import { getDb } from '#lib/server/db/app.ts';
import { attempt, requireAdmin, text } from '#lib/server/http.ts';
import { error } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const me = requireAdmin(locals);
	const { passwordLogin } = readConfig();
	return {
		passwordLogin,
		me: me.id,
		users: (await listUsers(getDb())).map((user) => ({
			id: user.id,
			username: user.username,
			displayName: user.displayName,
			isAdmin: user.isAdmin,
			disabled: user.disabled,
			viaProvider: Boolean(user.oidcSubject)
		}))
	};
};

function requirePasswords() {
	if (!readConfig().passwordLogin) error(404, 'Password sign-in is off.');
}

export const actions: Actions = {
	create: async ({ request, locals }) => {
		requireAdmin(locals);
		requirePasswords();
		const form = await request.formData();
		const username = text(form, 'username');
		const displayName = text(form, 'displayName');
		return attempt(
			async () => {
				const user = await createUser(getDb(), {
					username,
					displayName,
					password: text(form, 'password'),
					isAdmin: form.has('isAdmin')
				});
				return { done: `Added ${user.username}.` };
			},
			{ username, displayName }
		);
	},
	reset: async ({ request, locals }) => {
		requireAdmin(locals);
		requirePasswords();
		const form = await request.formData();
		return attempt(async () => {
			await resetPassword(getDb(), text(form, 'id'), text(form, 'password'));
			return { done: 'Password reset.' };
		});
	},
	disabled: async ({ request, locals }) => {
		requireAdmin(locals);
		const form = await request.formData();
		return attempt(async () => {
			await setDisabled(getDb(), text(form, 'id'), text(form, 'value') === 'true');
			return { done: 'Saved.' };
		});
	},
	admin: async ({ request, locals }) => {
		requireAdmin(locals);
		const form = await request.formData();
		return attempt(async () => {
			await setAdmin(getDb(), text(form, 'id'), text(form, 'value') === 'true');
			return { done: 'Saved.' };
		});
	}
};
