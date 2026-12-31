import { error, json, redirect } from '@sveltejs/kit';
import type { Handle, HandleServerError, ServerInit } from '@sveltejs/kit/hooks';
import { clearSessionCookie, SESSION_COOKIE, setSessionCookie } from '#lib/server/auth/cookie.ts';
import { validateSession } from '#lib/server/auth/session.ts';
import { proxyWarning, readConfig } from '#lib/server/config.ts';
import { getDb, stopDb } from '#lib/server/db/app.ts';
import { missingExtension, runMigrations } from '#lib/server/db/migrate.ts';
import { describeError } from '#lib/server/log.ts';
import { startRefreshJob } from '#lib/server/refresh-job.ts';
import { dropWaitingOnSignal, trackRequests } from '#lib/server/shutdown.ts';

const requests = trackRequests();
/** As long as a request is given to finish once the server has closed. */
const FINISH_WITHIN_MS = 10_000;

export const init: ServerInit = async () => {
	// Before the server listens, so that no connection goes unseen.
	dropWaitingOnSignal();
	try {
		await runMigrations(readConfig().databaseUrl);
	} catch (error) {
		const line = missingExtension(error);
		if (!line) throw error;
		// Thrown on, it would print a stack trace that buries this.
		console.error(line);
		process.exit(1);
	}
	const warning = proxyWarning();
	if (warning) console.warn(warning);
	// Runs on its own timer, so neither startup nor /healthz waits for TMDB.
	const refreshing = startRefreshJob(getDb());
	// The server has stopped listening; open database connections would keep the process alive.
	process.once(
		'sveltekit:shutdown',
		() => void Promise.all([refreshing.stop(), requests.settled(FINISH_WITHIN_MS)]).finally(stopDb)
	);
};

// SvelteKit would print the error whole, parameters and all.
export const handleError: HandleServerError = ({ kind, error: thrown, event }) => {
	if (kind !== 'unknown') return;
	console.error(`${event.request.method} ${event.url.pathname}: ${describeError(thrown)}`);
};

const PUBLIC = /^\/(login|setup|healthz|auth\/.*)\/?$/;
// Asked by a script, which needs a status rather than the sign-in page.
const ASKED_BY_SCRIPT = /^\/t\/[^/]+\/suggest(\/|$)/;

export const handle: Handle = (input) => requests.during(() => respond(input));

const respond: Handle = async ({ event, resolve }) => {
	const { pathname } = event.url;
	// The health check must answer for itself when the database is down.
	if (pathname === '/healthz') return resolve(event);

	const token = event.cookies.get(SESSION_COOKIE);
	const user = token ? await validateSession(getDb(), token) : null;
	event.locals.user = user;
	// Sending the cookie again keeps it alive as long as the session it names.
	if (token && user) setSessionCookie(event.cookies, token);
	else if (token) clearSessionCookie(event.cookies);

	if (!user && ASKED_BY_SCRIPT.test(pathname)) {
		return json({ message: 'Sign in first.' }, { status: 401 });
	}
	if (!user && !PUBLIC.test(pathname)) redirect(303, '/login');
	if (/^\/admin(\/|$)/.test(pathname) && !user?.isAdmin) error(403, 'Only an admin can see this.');

	const response = await resolve(event);
	// Pages hold people's lists: nothing between here and the reader may keep a copy.
	response.headers.set('cache-control', 'private, no-store');
	return response;
};
