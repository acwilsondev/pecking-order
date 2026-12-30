import { error, redirect } from '@sveltejs/kit';
import { FLOW_COOKIE, flowCookie } from '#lib/server/auth/cookie.ts';
import { beginSignIn } from '#lib/server/auth/oidc.ts';
import { readConfig } from '#lib/server/config.ts';
import { logSignInFailure } from '#lib/server/log.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ cookies }) => {
	const { oidc } = readConfig();
	if (!oidc) error(404, 'Not found');

	let target = '/login?failed';
	try {
		const { url, flow } = await beginSignIn(oidc);
		cookies.set(FLOW_COOKIE, JSON.stringify(flow), { ...flowCookie(), maxAge: 600 });
		target = url.toString();
	} catch (e) {
		logSignInFailure(e);
	}
	// The provider is another site; SvelteKit wants that said out loud.
	redirect(303, target, { external: true });
};
