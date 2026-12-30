import type { FieldDef, FieldValues } from './server/db/schema.ts';

/** An item's extra fields on one line. Fields the topic no longer has are not shown. */
export function subtitle(defs: readonly FieldDef[], values: FieldValues): string {
	return defs
		.map((def) => values[def.key])
		.filter((value) => value !== undefined && value !== '')
		.join(' · ');
}

export const formatScore = (score: number) => score.toFixed(1);
