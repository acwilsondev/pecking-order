/** Finding something on a list that is already on the page, or about to be drawn. */
import { fieldValue } from './format.ts';
import type { FieldDef, FieldValues } from './server/db/schema.ts';

/** A list shorter than this has no search box. */
export const SEARCH_FROM = 10;

/** Without case, accents, punctuation or spaces, so that "spider man" finds "Spider-Man". */
export const searchKey = (text: string): string =>
	text
		.normalize('NFKD')
		// Latin accents only: the marks of other scripts change what a letter is.
		.replace(/[\u0300-\u036f\p{P}\s]/gu, '')
		.toLowerCase();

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
