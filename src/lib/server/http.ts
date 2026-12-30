/** Turns service errors into the right HTTP answers. */
import { error, fail, redirect } from '@sveltejs/kit';
import { Forbidden, InputError, NotFound } from './errors.ts';
import type { User } from './db/schema.ts';

export function requireUser(locals: App.Locals): User {
	if (!locals.user) redirect(303, '/login');
	return locals.user;
}

export function requireAdmin(locals: App.Locals): User {
	const user = requireUser(locals);
	if (!user.isAdmin) error(403, 'Only an admin can do this.');
	return user;
}

/** For form actions: what the user can fix comes back to the form. */
export async function attempt<T, E extends Record<string, unknown>>(
	run: () => T | Promise<T>,
	extra?: E
) {
	try {
		return await run();
	} catch (e) {
		if (e instanceof InputError) return fail(400, { message: e.message, ...(extra as E) });
		if (e instanceof Forbidden) error(403, e.message);
		if (e instanceof NotFound) error(404, e.message);
		throw e;
	}
}

/** For loads: a missing row is a missing page. */
export async function found<T>(promise: Promise<T>): Promise<T> {
	try {
		return await promise;
	} catch (e) {
		if (e instanceof NotFound) error(404, e.message);
		throw e;
	}
}

export const text = (form: FormData, name: string): string => {
	const value = form.get(name);
	return typeof value === 'string' ? value : '';
};
