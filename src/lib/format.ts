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

/** Says which of a linked item's fields came from its source. */
export function fromSource(keys: readonly string[], source = 'TMDB'): string {
	const labels: Record<string, string> = {
		year: source === 'TMDB' ? 'release year' : 'first published year'
	};
	const named = keys.map((key) => labels[key] ?? key);
	const text = `${named.join(' and ')} ${keys.length > 1 ? 'come' : 'comes'} from ${source}.`;
	return text[0]!.toUpperCase() + text.slice(1);
}
