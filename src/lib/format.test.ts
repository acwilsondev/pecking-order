import { describe, expect, it } from 'vitest';
import { fieldValue, subtitle } from './format.ts';

const city = { key: 'city', label: 'City', type: 'text' as const };

describe('extra fields on screen', () => {
	it('show only the fields the topic still has', () => {
		expect(subtitle([city], { city: 'Springfield', cuisine: 'Thai' })).toBe('Springfield');
		expect(subtitle([], { cuisine: 'Thai' })).toBe('');
	});

	it('are blank when an item has no value, whatever the field is called', () => {
		const odd = { key: 'constructor', label: 'Constructor', type: 'text' as const };
		expect(subtitle([odd, city], { city: 'Springfield' })).toBe('Springfield');
		expect(fieldValue({}, 'constructor')).toBeUndefined();
		expect(fieldValue({ constructor: 'Ferrari' }, 'constructor')).toBe('Ferrari');
	});
});
