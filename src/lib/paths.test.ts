import { describe, expect, it } from 'vitest';
import { insidePath, topicPath } from './paths.ts';

describe('topic addresses', () => {
	it('are safe to put in a header', () => {
		expect(topicPath('restaurants')).toBe('/t/restaurants');
		expect(topicPath('映画', 'rank', 'abc')).toBe('/t/%E6%98%A0%E7%94%BB/rank/abc');
	});
});

describe('a path to return to', () => {
	it('is kept when it is inside the app', () => {
		expect(insidePath('/t/restaurants?tab=compare&with=abc&q=caf%C3%A9#item-1')).toBe(
			'/t/restaurants?tab=compare&with=abc&q=caf%C3%A9#item-1'
		);
		expect(insidePath('/t/映画?q=a b')).toBe('/t/%E6%98%A0%E7%94%BB?q=a%20b');
		expect(insidePath('/')).toBe('/');
	});

	it.each([
		'https://evil.example/',
		'//evil.example',
		'/\\evil.example',
		'/\t/evil.example',
		'/\n/evil.example',
		'/.//evil.example',
		'/t/..//evil.example',
		'/%2e//evil.example',
		'//[',
		'//a b',
		'//x:99999',
		'javascript:alert(1)',
		't/restaurants',
		'',
		null
	])('is refused when it could lead elsewhere: %j', (path) => {
		expect(insidePath(path)).toBeNull();
	});
});
