/**
 * A topic's address. Slugs keep letters of any script, and a redirect header can only carry
 * ASCII, so every redirect goes through here.
 */
export function topicPath(slug: string, ...rest: string[]): string {
	return ['/t', encodeURIComponent(slug), ...rest].join('/');
}
