import type { FieldDef, FieldValues } from './server/db/schema.ts';

/** The item's own value for a field; never something inherited, such as "constructor". */
export function fieldValue(values: FieldValues, key: string): string | number | undefined {
	return Object.hasOwn(values, key) ? values[key] : undefined;
}

/** An item's extra fields on one line. Fields the topic no longer has are not shown. */
export function subtitle(defs: readonly FieldDef[], values: FieldValues): string {
	return defs
		.map((def) => fieldValue(values, def.key))
		.filter((value) => value !== undefined && value !== '')
		.join(' · ');
}

export const formatScore = (score: number) => score.toFixed(1);

/** Says which of a linked film's fields are TMDB's. */
export function fromTmdb(keys: readonly string[]): string {
	if (keys.length > 1) return 'Release year and director come from TMDB.';
	return keys[0] === 'year' ? 'Release year comes from TMDB.' : 'Director comes from TMDB.';
}
