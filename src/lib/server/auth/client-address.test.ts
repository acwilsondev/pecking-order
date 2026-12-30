import { describe, expect, it } from 'vitest';
import { addressKey, clientAddress } from './client-address.ts';

describe('the address a sign-in is counted against', () => {
	it.each([
		['192.0.2.7', '192.0.2.7'],
		['192.0.2.7:5555', '192.0.2.7'],
		['::ffff:192.0.2.7', '192.0.2.7'],
		['2001:db8:1:2:aaaa:bbbb:cccc:dddd', '2001:db8:1:2::/64'],
		['2001:DB8:1:2::9', '2001:db8:1:2::/64'],
		['[2001:db8:1:2::9]:443', '2001:db8:1:2::/64'],
		['2001:db8::1', '2001:db8:0:0::/64'],
		['fe80::1%eth0', 'fe80:0:0:0::/64'],
		['::1', '0:0:0:0::/64']
	])('reads %s as %s', (given, key) => {
		expect(addressKey(given)).toBe(key);
	});

	it('cuts anything that is not an address short', () => {
		expect(addressKey('x'.repeat(5000))).toHaveLength(64);
	});

	it('shares one bucket when the server cannot tell the address', () => {
		const event = {
			getClientAddress: () => {
				throw new Error('Address header is absent from request');
			}
		};
		expect(clientAddress(event)).toBe('unknown');
	});
});
