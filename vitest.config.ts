import { defineConfig } from 'vitest/config';

// Server code and the engine are plain TypeScript, so the tests need no Svelte plugin.
export default defineConfig({
	test: {
		projects: [
			{ test: { name: 'unit', include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'] } },
			{
				test: {
					name: 'db',
					// Nothing in a test may reach the real TMDB: the default address leads nowhere.
					env: { TMDB_TEST_BASE_URL: 'http://127.0.0.1:9' },
					include: ['tests/db/**/*.test.ts'],
					globalSetup: ['tests/support/pg-global.ts'],
					testTimeout: 30_000,
					hookTimeout: 60_000
				}
			}
		]
	}
});
