import { describe, expect, it } from 'vitest';
import { createLimiter } from './rate-limit.ts';

const minutes = (n: number) => n * 60_000;
const fill = (limiter: ReturnType<typeof createLimiter>, key: string, times: number) => {
	for (let i = 0; i < times; i++) limiter.attempt(key);
};

describe('sign-in limiter', () => {
	it('refuses a try over the limit within 15 minutes, then lets one through later', () => {
		let now = 0;
		const limiter = createLimiter({ max: 5, now: () => now });
		for (let i = 0; i < 5; i++) expect(limiter.attempt('a')).toBe(true);
		expect(limiter.attempt('a')).toBe(false);
		expect(limiter.attempt('b')).toBe(true);

		now = minutes(15) - 1;
		expect(limiter.attempt('a')).toBe(false);
		now = minutes(15);
		expect(limiter.attempt('a')).toBe(true);
	});

	it('forgets a name on reset, and one try on refund', () => {
		const limiter = createLimiter({ max: 5, now: () => 0 });
		fill(limiter, 'a', 5);
		limiter.reset('a');
		expect(limiter.attempt('a')).toBe(true);

		fill(limiter, 'b', 5);
		limiter.refund('b');
		expect(limiter.attempt('b')).toBe(true);
		expect(limiter.attempt('b')).toBe(false);
	});

	it('drops expired entries however few there are', () => {
		let now = 0;
		const limiter = createLimiter({ max: 5, now: () => now });
		fill(limiter, 'a', 1);
		fill(limiter, 'b', 1);
		now = minutes(16);
		limiter.attempt('c');
		expect(limiter.size).toBe(1);
	});

	it('never holds more than its number of names', () => {
		const limiter = createLimiter({ max: 5, maxKeys: 10, now: () => 0 });
		for (let i = 0; i < 1000; i++) limiter.attempt(`name${i}`);
		expect(limiter.size).toBe(10);
	});

	it('keeps active limits and the closest to them when flooded', () => {
		const limiter = createLimiter({ max: 5, maxKeys: 10, now: () => 0 });
		fill(limiter, 'blocked', 5);
		fill(limiter, 'nearly', 4);
		for (let i = 0; i < 1000; i++) limiter.attempt(`flood${i}`);

		expect(limiter.attempt('blocked')).toBe(false);
		expect(limiter.attempt('nearly')).toBe(true);
		expect(limiter.attempt('nearly')).toBe(false);
	});

	it('still lets newcomers in when every place holds an active limit', () => {
		const limiter = createLimiter({ max: 5, maxKeys: 3, now: () => 0 });
		for (const key of ['a', 'b', 'c']) fill(limiter, key, 5);

		expect(limiter.attempt('newcomer')).toBe(true);
		expect(limiter.size).toBe(3);
		for (const key of ['a', 'b', 'c']) expect(limiter.attempt(key)).toBe(false);
	});
});
