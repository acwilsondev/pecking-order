import { describe, expect, it } from 'vitest';
import { fullDate, rankedAgo, timeZoneOr } from './dates.ts';

const at = (iso: string) => new Date(iso);
const now = at('2026-06-15T12:00:00Z');
const ago = (iso: string, zone = 'UTC') => rankedAgo(at(iso), now, zone);

describe('how long ago something was ranked', () => {
	it('counts days, then weeks, months and years', () => {
		expect(ago('2026-06-15T00:00:00Z')).toBe('Ranked today');
		expect(ago('2026-06-14T23:59:00Z')).toBe('Ranked yesterday');
		expect(ago('2026-06-09T12:00:00Z')).toBe('Ranked 6 days ago');
		expect(ago('2026-06-08T12:00:00Z')).toBe('Ranked 1 week ago');
		expect(ago('2026-05-16T12:00:00Z')).toBe('Ranked 4 weeks ago');
		expect(ago('2026-05-15T12:00:00Z')).toBe('Ranked 1 month ago');
		expect(ago('2026-03-15T12:00:00Z')).toBe('Ranked 3 months ago');
		expect(ago('2025-06-16T12:00:00Z')).toBe('Ranked 11 months ago');
		expect(ago('2025-06-15T12:00:00Z')).toBe('Ranked 1 year ago');
		expect(ago('2023-01-01T12:00:00Z')).toBe('Ranked 3 years ago');
	});

	it('never looks ahead, should the clocks disagree', () => {
		expect(ago('2026-06-17T12:00:00Z')).toBe('Ranked today');
	});

	it('goes by the calendar where the person is', () => {
		// 23:00 UTC on the 14th is already the 15th in Tokyo, and still the 14th in Lima.
		expect(ago('2026-06-14T23:00:00Z', 'Asia/Tokyo')).toBe('Ranked today');
		expect(ago('2026-06-14T23:00:00Z', 'America/Lima')).toBe('Ranked yesterday');
		expect(fullDate(at('2026-03-02T23:00:00Z'), 'Asia/Tokyo')).toBe('3 March 2026');
		expect(fullDate(at('2026-03-02T23:00:00Z'), 'UTC')).toBe('2 March 2026');
	});

	it('falls back to UTC for a time zone it does not know', () => {
		expect(timeZoneOr('Europe/Paris')).toBe('Europe/Paris');
		expect(timeZoneOr('Nowhere/Special')).toBe('UTC');
		expect(timeZoneOr(undefined)).toBe('UTC');
		expect(timeZoneOr('x'.repeat(5000))).toBe('UTC');
	});
});
