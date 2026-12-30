import type { ServerInit } from '@sveltejs/kit/hooks';
import { databaseUrl } from '#lib/server/config.ts';
import { runMigrations } from '#lib/server/db/migrate.ts';

export const init: ServerInit = async () => {
	await runMigrations(databaseUrl());
};
