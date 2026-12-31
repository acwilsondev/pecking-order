/**
 * Dates as the person reads them. The server works them out in the time zone the browser has said
 * it is in. Until it has, they are in UTC, and the browser writes them again in its own.
 */

/** The cookie the browser names its time zone in. */
export const TIME_ZONE_COOKIE = 'tz';

/** The named time zone if it is one, and UTC otherwise. */
export function timeZoneOr(name: string | undefined): string {
	if (!name || name.length > 100) return 'UTC';
	try {
		new Intl.DateTimeFormat('en', { timeZone: name });
		return name;
	} catch {
		return 'UTC';
	}
}

/** The calendar date there, as year, month and day. */
function calendarDate(date: Date, timeZone: string) {
	const parts = new Intl.DateTimeFormat('en-US', {
		timeZone,
		year: 'numeric',
		month: 'numeric',
		day: 'numeric'
	}).formatToParts(date);
	const part = (type: string) => Number(parts.find((p) => p.type === type)!.value);
	return { year: part('year'), month: part('month'), day: part('day') };
}

const counted = (n: number, unit: string) => `Ranked ${n} ${unit}${n === 1 ? '' : 's'} ago`;

export function rankedAgo(then: Date, now: Date, timeZone: string): string {
	const a = calendarDate(then, timeZone);
	const b = calendarDate(now, timeZone);
	const dayNumber = (d: typeof a) => Date.UTC(d.year, d.month - 1, d.day) / 86_400_000;
	const days = dayNumber(b) - dayNumber(a);
	if (days <= 0) return 'Ranked today';
	if (days === 1) return 'Ranked yesterday';
	if (days < 7) return counted(days, 'day');
	const months = (b.year - a.year) * 12 + b.month - a.month - (b.day < a.day ? 1 : 0);
	if (months < 1) return counted(Math.floor(days / 7), 'week');
	if (months < 12) return counted(months, 'month');
	return counted(Math.floor(months / 12), 'year');
}

/** Such as "3 March 2026". */
export const fullDate = (date: Date, timeZone: string): string =>
	new Intl.DateTimeFormat('en-GB', {
		timeZone,
		day: 'numeric',
		month: 'long',
		year: 'numeric'
	}).format(date);
