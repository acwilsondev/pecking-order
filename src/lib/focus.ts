/**
 * Focuses a heading as it appears. After going back or forward it appears on a screen that is still
 * inert, which cannot take the focus, so it is focused once the screen no longer is.
 */
export function focusWhenLive(node: HTMLElement): (() => void) | void {
	const frozen = node.closest('[inert]');
	if (!frozen) return node.focus();
	const watching = new MutationObserver(() => {
		if (frozen.hasAttribute('inert')) return;
		watching.disconnect();
		// The router has just put the scroll where it was; focusing must not move it.
		node.focus({ preventScroll: true });
	});
	watching.observe(frozen, { attributeFilter: ['inert'] });
	return () => watching.disconnect();
}
