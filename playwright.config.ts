import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
	testDir: 'e2e',
	fullyParallel: true,
	workers: 4,
	forbidOnly: Boolean(process.env.CI),
	reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
	globalSetup: './e2e/support/global-setup.ts',
	// A phone first: every test runs at 390x844.
	use: {
		...devices['Desktop Chrome'],
		viewport: { width: 390, height: 844 },
		hasTouch: true,
		trace: 'retain-on-failure'
	}
});
