import { error, redirect } from '@sveltejs/kit';
import { clientAddress } from '#lib/server/auth/client-address.ts';
import { setSessionCookie } from '#lib/server/auth/cookie.ts';
import { createSession } from '#lib/server/auth/session.ts';
import { hasUsers, signIn } from '#lib/server/auth/users.ts';
import { readConfig } from '#lib/server/config.ts';
import { getDb } from '#lib/server/db/app.ts';
import { attempt, text } from '#lib/server/http.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	if (locals.user) redirect(303, '/');
	const { passwordLogin, oidc } = readConfig();
	const needsSetup = passwordLogin && !(await hasUsers(getDb()));
	// With a provider, the first person can sign in through it instead.
	if (needsSetup && !oidc) redirect(303, '/setup');
	return {
		passwordLogin,
		provider: oidc?.name ?? null,
		needsSetup,
		failed: url.searchParams.has('failed')
	};
};

export const actions: Actions = {
	default: async (event) => {
		const { request, cookies } = event;
		if (!readConfig().passwordLogin) error(404, 'Password sign-in is off.');
		const form = await request.formData();
		const username = text(form, 'username');
		return attempt(
			async () => {
				const user = await signIn(getDb(), username, text(form, 'password'), clientAddress(event));
				setSessionCookie(cookies, (await createSession(getDb(), user.id)).token);
				redirect(303, '/');
			},
			{ username }
		);
	}
};
