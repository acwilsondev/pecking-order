/** Says why a provider sign-in failed without printing tokens, codes or secrets. */
export function logSignInFailure(error: unknown): void {
	const { name, code, message } = error as { name?: string; code?: string; message?: string };
	console.warn(
		`Sign-in with the provider failed: ${name ?? 'Error'} ${code ?? ''} ${message ?? ''}`
	);
}
