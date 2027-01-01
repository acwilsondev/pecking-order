/**
 * A topic's address. Slugs keep letters of any script, and a redirect header can only carry
 * ASCII, so every redirect goes through here.
 */
export function topicPath(slug: string, ...rest: string[]): string {
	return ['/t', encodeURIComponent(slug), ...rest].join('/');
}

const NOWHERE = 'http://app.invalid';

/**
 * A path that came in from outside, such as where to go back to: returned in its plain form if it
 * stays inside the app, and null otherwise.
 */
export function insidePath(path: string | null): string | null {
	// Browsers read a backslash as a slash, and drop tabs and newlines: either can turn a path into
	// another site's address.
	// eslint-disable-next-line no-control-regex
	if (!path?.startsWith('/') || /[\u0000-\u001f\\]/.test(path)) return null;
	// Such as "//[", which is no address at all and would make the line below throw.
	if (!URL.canParse(path, NOWHERE)) return null;
	const url = new URL(path, NOWHERE);
	const plain = `${url.pathname}${url.search}${url.hash}`;
	// Dot segments can leave two slashes in front, which again names another site.
	return url.origin === NOWHERE && !plain.startsWith('//') ? plain : null;
}
