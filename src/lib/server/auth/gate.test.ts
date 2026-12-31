import { describe, expect, it } from 'vitest';
import { createGate } from './gate.ts';

/** Work that finishes when it is told to. */
function jobs() {
	const started: (() => void)[] = [];
	const job = () => new Promise<string>((done) => started.push(() => done('done')));
	return { started, job };
}
const settle = () => new Promise((done) => setTimeout(done, 0));

describe('a gate', () => {
	it('runs two at a time for one key, the rest in turn, and other keys alongside', async () => {
		const gate = createGate({ running: 2, waiting: 2 });
		const { started, job } = jobs();
		const all = [1, 2, 3, 4].map(() => gate.run('a', job));
		void gate.run('b', job);
		await settle();
		expect(started).toHaveLength(3);
		// No room left to wait.
		expect(await gate.run('a', job)).toBeNull();

		started[0]!();
		await settle();
		expect(started).toHaveLength(4);
		while (started.length < 5) {
			started.forEach((finish) => finish());
			await settle();
		}
		started.forEach((finish) => finish());
		expect(await Promise.all(all)).toEqual(['done', 'done', 'done', 'done']);
		// Nothing is kept for a key with nothing under way.
		expect(gate.size).toBe(0);
	});

	it('frees the place of work that fails', async () => {
		const gate = createGate({ running: 1, waiting: 1 });
		await expect(gate.run('a', () => Promise.reject(new Error('no')))).rejects.toThrow('no');
		expect(await gate.run('a', async () => 'yes')).toBe('yes');
		expect(gate.size).toBe(0);
	});
});
