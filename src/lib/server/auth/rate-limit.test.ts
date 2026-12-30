import { describe, expect, it } from 'vitest';
import { createLimiter } from './rate-limit.ts';

describe('sign-in limiter', () => {
	it('refuses a 6th try within 15 minutes, then lets one through later', () => {
		let now = 0;
		const limiter = createLimiter(() => now);
		for (let i = 0; i < 5; i++) expect(limiter.attempt('a')).toBe(true);
		expect(limiter.attempt('a')).toBe(false);
		expect(limiter.attempt('b')).toBe(true);

		now = 15 * 60_000 - 1;
		expect(limiter.attempt('a')).toBe(false);
		now = 15 * 60_000;
		expect(limiter.attempt('a')).toBe(true);
	});

	it('forgets the failures of a name that then signs in', () => {
		const limiter = createLimiter(() => 0);
		for (let i = 0; i < 5; i++) limiter.attempt('a');
		limiter.reset('a');
		expect(limiter.attempt('a')).toBe(true);
	});
});
