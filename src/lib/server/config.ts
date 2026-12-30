import { z } from 'zod';

export function databaseUrl(env: NodeJS.ProcessEnv = process.env): string {
	return z
		.url({ protocol: /^postgres(ql)?$/, error: 'DATABASE_URL must be a postgres:// URL' })
		.parse(env.DATABASE_URL);
}
