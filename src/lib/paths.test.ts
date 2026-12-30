import { describe, expect, it } from 'vitest';
import { topicPath } from './paths.ts';

describe('topic addresses', () => {
	it('are safe to put in a header', () => {
		expect(topicPath('restaurants')).toBe('/t/restaurants');
		expect(topicPath('映画', 'rank', 'abc')).toBe('/t/%E6%98%A0%E7%94%BB/rank/abc');
	});
});
