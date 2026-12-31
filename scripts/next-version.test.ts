import { describe, expect, it } from 'vitest';
import { nextVersion } from './next-version.ts';

const next = (given: Partial<Parameters<typeof nextVersion>[0]>) =>
	nextVersion({ all: [], here: [], since: [], base: '0.4.0', ...given });

describe('the version of a build', () => {
	it('starts at the one in package.json', () => {
		expect(next({})).toBe('0.4.0');
	});

	it('is a new minor version for each merge, compared as numbers', () => {
		expect(next({ all: ['v0.4.0', 'v0.10.0', 'v0.9.3'] })).toBe('0.11.0');
	});

	it('follows package.json when that is ahead', () => {
		expect(next({ all: ['v0.12.0'], base: '1.0.0' })).toBe('1.0.0');
		expect(next({ all: ['v0.12.0', 'v1.0.0'], base: '1.0.0' })).toBe('1.1.0');
	});

	it('stays the same when a published commit is run again', () => {
		expect(next({ all: ['v0.4.0', 'v0.5.0'], here: ['v0.4.0'], since: ['v0.4.0', 'v0.5.0'] })).toBe(
			'0.4.0'
		);
	});

	it('is refused for a commit older than the last release', () => {
		expect(() => next({ all: ['v0.5.0'], since: ['v0.5.0'] })).toThrow('later commit');
	});

	it('ignores tags that are not plain versions', () => {
		expect(next({ all: ['v0.4.0', 'v2', 'v9.0.0-beta.1', 'very-old'], here: ['v2'] })).toBe(
			'0.5.0'
		);
	});

	it('refuses a package.json version it cannot count from', () => {
		expect(() => next({ base: '1.0.0-rc.1' })).toThrow('no plain version');
	});
});
