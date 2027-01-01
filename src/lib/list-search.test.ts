import { describe, expect, it } from 'vitest';
import { searchable, searchKey } from './list-search.ts';

const fields = [
	{ key: 'city', label: 'City', type: 'text' as const },
	{ key: 'year', label: 'Release year', type: 'number' as const }
];
const finds = (query: string, item: Parameters<typeof searchable>[1]) =>
	searchable(fields, item).includes(searchKey(query));

const item = {
	name: 'Amélie’s Spider-Man Café',
	originalTitle: 'Le Fabuleux Destin',
	fields: { city: 'São Paulo', year: 2001, gone: 'Ogdenville' }
};

describe('finding something on a list', () => {
	it('ignores case, accents and punctuation', () => {
		for (const query of ['amelie', 'AMÉLIE', 'amelies', "amelie's", 'spiderman', 'spider man']) {
			expect(finds(query, item), query).toBe(true);
		}
		expect(finds('amelia', item)).toBe(false);
	});

	it.each([
		['Łódź', 'lodz'],
		['Smørrebrød', 'smorrebrod'],
		['Straße', 'strasse'],
		['STRAẞE', 'strasse'],
		['Æbleskiver', 'aebleskiver'],
		['Bœuf', 'boeuf'],
		['Đakovo', 'dakovo'],
		['Ħamrun', 'hamrun'],
		['Þórsmörk', 'thorsmork'],
		['Seyðisfjörður', 'seydisfjordur'],
		['Kapalı Çarşı', 'kapali carsi'],
		['İstanbul', 'istanbul']
	])('takes the letters of %s for plain ones, both ways', (written, plain) => {
		const named = (name: string) => ({ name, originalTitle: null, fields: {} });
		expect(finds(plain, named(written))).toBe(true);
		expect(finds(written, named(plain))).toBe(true);
	});

	it('matches any part of the name, the original title and the topic’s extra fields', () => {
		for (const query of ['der-ma', 'fabuleux', 'sao paulo', '200']) {
			expect(finds(query, item), query).toBe(true);
		}
		// A field the topic no longer has is not shown, so not searched.
		expect(finds('ogdenville', item)).toBe(false);
	});

	it('does not run one part into the next', () => {
		expect(finds('cafele', item)).toBe(false);
		expect(finds('paulo2001', item)).toBe(false);
	});

	it('keeps symbols, so that they can be looked for', () => {
		const pizza = { name: '🍕 C++', originalTitle: null, fields: {} };
		expect(finds('🍕', pizza)).toBe(true);
		expect(finds('c++', pizza)).toBe(true);
		expect(finds('🍔', pizza)).toBe(false);
	});

	it('finds everything when nothing was asked', () => {
		expect(finds('', item)).toBe(true);
		expect(finds(' - ', item)).toBe(true);
	});
});
