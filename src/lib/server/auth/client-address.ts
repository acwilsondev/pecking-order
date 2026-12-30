import { isIPv4, isIPv6 } from 'node:net';

/** The eight groups of an IPv6 address, as numbers. */
function groups(address: string): number[] {
	const parse = (part: string) =>
		part
			? part.split(':').flatMap((group) => {
					if (!group.includes('.')) return [parseInt(group, 16)];
					const [a, b, c, d] = group.split('.').map(Number) as [number, number, number, number];
					return [a * 256 + b, c * 256 + d];
				})
			: [];
	const [head = '', tail] = address.split('::');
	const start = parse(head);
	if (tail === undefined) return start;
	const end = parse(tail);
	return [...start, ...Array<number>(8 - start.length - end.length).fill(0), ...end];
}

/**
 * What failures are counted against: an IPv4 address, or the /64 an IPv6 address is in, since
 * one machine can use every address of its /64.
 */
export function addressKey(given: string): string {
	// Some proxies add a port: "192.0.2.7:5555" or "[2001:db8::1]:443".
	const bare = (/^\[(.*)\](?::\d+)?$/.exec(given)?.[1] ?? given.replace(/^([\d.]+):\d+$/, '$1'))
		.split('%')[0]!
		.trim();
	if (isIPv4(bare)) return bare;
	if (!isIPv6(bare)) return bare.slice(0, 64);

	const all = groups(bare);
	// An IPv4 client of a dual-stack socket.
	if (all.slice(0, 5).every((g) => g === 0) && all[5] === 0xffff) {
		return [all[6]! >> 8, all[6]! & 255, all[7]! >> 8, all[7]! & 255].join('.');
	}
	return `${all
		.slice(0, 4)
		.map((g) => g.toString(16))
		.join(':')}::/64`;
}

export function clientAddress(event: { getClientAddress(): string }): string {
	try {
		return addressKey(event.getClientAddress());
	} catch (error) {
		// ADDRESS_HEADER is set but this request lacks it, or XFF_DEPTH is too large.
		console.warn(`Can't tell the client's address: ${(error as Error).message}`);
		return 'unknown';
	}
}
