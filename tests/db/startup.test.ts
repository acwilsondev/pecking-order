import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { closeDb } from '#lib/server/db/app.ts';
import { init } from '../../src/hooks.server';
import { emptyDatabase } from '../support/pg';

let url: string;
beforeAll(async () => {
	url = await emptyDatabase();
});
afterAll(async () => {
	vi.unstubAllEnvs();
	await closeDb();
});

describe('starting the app', () => {
	it('warns once that everyone behind a proxy shares one sign-in limit', async () => {
		vi.stubEnv('DATABASE_URL', url);
		vi.stubEnv('ORIGIN', 'https://rank.example.com');
		vi.stubEnv('ADDRESS_HEADER', '');
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

		await init();

		expect(warn.mock.calls).toEqual([[expect.stringContaining('ADDRESS_HEADER')]]);
		warn.mockRestore();
	});
});
