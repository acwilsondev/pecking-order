import { InputError } from './errors.ts';

/** Trimmed text, refused when blank (unless optional), too long or unstorable. */
export function cleanText(
	value: unknown,
	what: string,
	max: number,
	{ optional = false } = {}
): string {
	const text = typeof value === 'string' ? value.trim() : '';
	// Postgres cannot store a NUL character.
	if (text.includes('\u0000')) throw new InputError(`${what} has a character that can't be saved.`);
	if (!text && !optional) throw new InputError(`${what} can't be blank.`);
	// Count characters, not UTF-16 units, so emoji count once.
	if ([...text].length > max) throw new InputError(`${what} can be ${max} characters at most.`);
	return text;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ids arrive from URLs and forms; anything else would make Postgres raise. */
export const isId = (value: unknown): value is string =>
	typeof value === 'string' && UUID.test(value);
