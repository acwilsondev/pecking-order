import type { User } from '#lib/server/db/schema.ts';

/** Enough of a SvelteKit request event to call a load, an action or the hook. */
export function fakeEvent(
	path: string,
	{
		user = null,
		form,
		cookies = {},
		address = '192.0.2.1'
	}: {
		user?: User | null;
		form?: Record<string, string>;
		cookies?: Record<string, string>;
		address?: string;
	} = {}
) {
	const jar = new Map(Object.entries(cookies));
	const options = new Map<string, Record<string, unknown>>();
	const url = new URL(path, 'http://localhost');
	const body = form ? new URLSearchParams(form) : undefined;
	return {
		url,
		params: {},
		request: new Request(url, body ? { method: 'POST', body } : {}),
		locals: { user },
		getClientAddress: () => address,
		setHeaders: () => {},
		cookies: {
			get: (name: string) => jar.get(name),
			set: (name: string, value: string, opts: Record<string, unknown>) => {
				jar.set(name, value);
				options.set(name, opts);
			},
			delete: (name: string) => void jar.delete(name)
		},
		jar,
		options
	};
}

/** Runs a load, action or hook and reports what it returned or threw. */
export async function outcome(run: () => unknown): Promise<{
	status: number;
	location?: string;
	data?: unknown;
}> {
	try {
		const result = (await run()) as { status?: number; data?: unknown } | undefined;
		if (result?.status && result.data !== undefined) {
			return { status: result.status, data: result.data };
		}
		return { status: 200, data: result };
	} catch (thrown) {
		const { status, location } = thrown as { status?: number; location?: string };
		if (!status) throw thrown;
		return { status, location };
	}
}
