/** Finding something on a list that is already on the page, or about to be drawn. */
import { fieldValue } from './format.ts';
import type { FieldDef, FieldValues } from './server/db/schema.ts';

/** A list shorter than this has no search box. */
export const SEARCH_FROM = 10;

/** Letters that are typed as plain ones, and that Unicode does not split into letter and accent. */
const PLAIN: Record<string, string> = {
	æ: 'ae',
	ð: 'd',
	đ: 'd',
	ħ: 'h',
	ı: 'i',
	ł: 'l',
	ø: 'o',
	œ: 'oe',
	ß: 'ss',
	þ: 'th',
	ŧ: 't'
};

/** Without case, accents, punctuation or spaces, so that "spider man" finds "Spider-Man". */
export const searchKey = (text: string): string =>
	text
		.normalize('NFKD')
		// First, as lowering "İ" leaves a dot behind to be taken off.
		.toLowerCase()
		// Latin accents only: the marks of other scripts change what a letter is.
		.replace(/[\u0300-\u036f\p{P}\s]/gu, '')
		.replace(/[æðđħıłøœßþŧ]/g, (letter) => PLAIN[letter]!);

/** Everything of an item that a search looks in. A query never runs from one part into the next. */
export function searchable(
	defs: readonly FieldDef[],
	item: { name: string; originalTitle: string | null; fields: FieldValues }
): string {
	return [
		item.name,
		item.originalTitle ?? '',
		...defs.map((def) => String(fieldValue(item.fields, def.key) ?? ''))
	]
		.map(searchKey)
		.join('\n');
}
