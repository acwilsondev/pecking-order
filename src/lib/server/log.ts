/**
 * One line of a failure, without the values involved. A database error carries the query's
 * parameters (names, notes, password hashes) in its message, and Postgres may quote the bad
 * value in its own, so for those only the code, the names and the parameterized query are kept.
 */
export function describeError(error: unknown): string {
	if (!(error instanceof Error)) return 'A value that is not an Error was thrown';
	const { query, cause } = error as Error & { query?: unknown; cause?: unknown };
	const database = (typeof query === 'string' ? cause : error) as
		{ severity?: string; code?: string; table_name?: string; constraint_name?: string } | undefined;
	if (typeof query !== 'string' && !database?.severity) return error.stack ?? error.message;

	const frames = (error.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line));
	return [
		['Database error', database?.code, database?.table_name, database?.constraint_name]
			.filter(Boolean)
			.join(' '),
		typeof query === 'string' ? `query: ${query}` : '',
		...frames
	]
		.filter(Boolean)
		.join('\n');
}

/** Says why a provider sign-in failed without printing tokens, codes or secrets. */
export function logSignInFailure(error: unknown): void {
	const { code } = error as { code?: string };
	console.warn(`Sign-in with the provider failed: ${code ?? ''} ${describeError(error)}`);
}
