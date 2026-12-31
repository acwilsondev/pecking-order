/**
 * Prints the version for the commit that is checked out, for the job that publishes main.
 * Every merge is a new minor version. To start a new major one, set "version" in package.json.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

type Version = [major: number, minor: number, patch: number];

function parse(text: string): Version | null {
	const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(text);
	return match && [Number(match[1]), Number(match[2]), Number(match[3])];
}

const compare = (a: Version, b: Version) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

const newest = (tags: string[]) =>
	tags
		.map(parse)
		.filter((version) => version !== null)
		.sort(compare)
		.at(-1);

export function nextVersion(from: {
	/** Every tag in the repository. */
	all: string[];
	/** The tags on this commit. */
	here: string[];
	/** The tags on this commit and on commits after it. */
	since: string[];
	/** The version in package.json. */
	base: string;
}): string {
	// Published before, and run again.
	const same = newest(from.here);
	if (same) return same.join('.');
	// It would replace something newer.
	if (newest(from.since)) throw new Error('A later commit has been released already.');

	const base = parse(from.base);
	if (!base) throw new Error(`package.json has no plain version: ${from.base}`);
	const last = newest(from.all);
	if (!last || compare(base, last) > 0) return base.join('.');
	return `${last[0]}.${last[1] + 1}.0`;
}

if (import.meta.main) {
	const tags = (...args: string[]) =>
		execFileSync('git', ['tag', '--list', 'v*', ...args], { encoding: 'utf8' })
			.split('\n')
			.filter(Boolean);
	console.log(
		nextVersion({
			all: tags(),
			here: tags('--points-at', 'HEAD'),
			since: tags('--contains', 'HEAD'),
			base: JSON.parse(readFileSync('package.json', 'utf8')).version
		})
	);
}
