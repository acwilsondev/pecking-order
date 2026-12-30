import { error, redirect } from '@sveltejs/kit';
import { FLOW_COOKIE, flowCookie, setSessionCookie } from '#lib/server/auth/cookie.ts';
import { finishSignIn, userForIdentity, type Flow } from '#lib/server/auth/oidc.ts';
import { createSession } from '#lib/server/auth/session.ts';
import { readConfig } from '#lib/server/config.ts';
import { getDb } from '#lib/server/db/app.ts';
import { logSignInFailure } from '#lib/server/log.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ cookies, url }) => {
	const { oidc } = readConfig();
	if (!oidc) error(404, 'Not found');

	const stored = cookies.get(FLOW_COOKIE);
	cookies.delete(FLOW_COOKIE, flowCookie());

	let target = '/login?failed';
	try {
		if (!stored) throw new Error('No sign-in was started in this browser');
		const identity = await finishSignIn(oidc, url.search, JSON.parse(stored) as Flow);
		const user = await userForIdentity(getDb(), identity, oidc.adminGroup);
		if (!user.disabled) {
			setSessionCookie(cookies, (await createSession(getDb(), user.id)).token);
			target = '/';
		}
	} catch (e) {
		logSignInFailure(e);
	}
	redirect(303, target);
};
