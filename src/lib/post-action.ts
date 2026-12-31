/**
 * Calls a form action from a script that keeps its own state, without reloading the page's data,
 * and says in one shape what became of it.
 */
import { applyAction, deserialize } from '$app/forms';

export type Posted<T> =
	| { kind: 'done'; data: T }
	/** `retry` says whether sending it again could work. */
	| { kind: 'failed'; message: string; retry: boolean }
	/** The app sent the person elsewhere, such as to sign in. */
	| { kind: 'redirected' };

export async function postAction<T>(action: string, body: FormData): Promise<Posted<T>> {
	const failed = (message: string, retry: boolean) => ({
		kind: 'failed' as const,
		message,
		retry
	});
	let response: Response;
	let text: string;
	try {
		response = await fetch(action, {
			method: 'POST',
			body,
			headers: { 'x-sveltekit-action': 'true', accept: 'application/json' }
		});
		text = await response.text();
	} catch {
		return failed("The server couldn't be reached.", true);
	}

	let result: ReturnType<typeof deserialize>;
	try {
		result = deserialize(text);
	} catch {
		// Not an answer from the app: a proxy's error page, say.
		return failed('The server had a problem.', true);
	}
	if (result.type === 'redirect') {
		await applyAction(result);
		return { kind: 'redirected' };
	}
	if (result.type === 'failure') {
		return failed(String(result.data?.message ?? "That couldn't be saved."), false);
	}
	if (result.type === 'error') {
		return (result.status ?? response.status) >= 500
			? failed('The server had a problem.', true)
			: failed(result.error?.message ?? "That couldn't be saved.", false);
	}
	return { kind: 'done', data: result.data as T };
}
