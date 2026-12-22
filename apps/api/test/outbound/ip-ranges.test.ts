import ipaddr from 'ipaddr.js';
import { describe, expect, it } from 'vitest';
import { BUILTIN_BLOCKED_IP_RANGES } from '../../src/config/sections/outbound.js';
import { EXTRA_BLOCKED_IP_RANGES, isBlockedAddress } from '../../src/outbound/ip-ranges.js';

const ranges = [...BUILTIN_BLOCKED_IP_RANGES, ...EXTRA_BLOCKED_IP_RANGES];

function fromNumber(value: bigint, bytes: number): string {
  const octets = Array.from({ length: bytes }, (_, i) => Number((value >> BigInt(8 * i)) & 255n));
  return ipaddr.fromByteArray(octets.reverse()).toString();
}

describe('isBlockedAddress', () => {
  it.each(ranges)('checks both edges and neighboring addresses of %s', (range) => {
    const [network, prefix] = ipaddr.parseCIDR(range);
    const octets = network.toByteArray();
    const first = octets.reduce((value, byte) => (value << 8n) + BigInt(byte), 0n);
    const limit = 1n << BigInt(octets.length * 8);
    const last = first + (limit >> BigInt(prefix)) - 1n;

    for (const point of [first, last]) {
      expect(isBlockedAddress(fromNumber(point, octets.length))).toBe(true);
    }
    for (const point of [first - 1n, last + 1n]) {
      if (point < 0n || point >= limit) continue;
      const neighbor = fromNumber(point, octets.length);
      const address = ipaddr.parse(neighbor);
      const adjacent = ranges.some((other) => {
        const [base, bits] = ipaddr.parseCIDR(other);
        return address.kind() === base.kind() && address.match(base, bits);
      });
      expect(isBlockedAddress(neighbor)).toBe(adjacent);
    }
  });
  it.each([
    '::ffff:127.0.0.1',
    '64:ff9b::7f00:1',
    '::1',
    '::a00:1',
    '::ffff:0:a9fe:a9fe',
    '5f00::1',
    '2606:4700::1111%eth0',
    'fe80::',
    'fc00::',
    'hostname',
    'fe80::1%lo0',
  ])('blocks %s', (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  it.each(['8.8.8.8', '2606:4700::1111', '::ffff:8.8.8.8', '64:ff9b::808:808'])(
    'allows %s',
    (address) => {
      expect(isBlockedAddress(address)).toBe(false);
    },
  );
  it('applies exceptions and additive blocks to the relevant address family', () => {
    expect(isBlockedAddress('::ffff:10.1.2.3', ['10.0.0.0/8'])).toBe(false);
    expect(isBlockedAddress('64:ff9b::a01:203', ['10.0.0.0/8'])).toBe(false);
    expect(isBlockedAddress('64:ff9b::a01:203', ['64:ff9b::/96'])).toBe(true);
    expect(isBlockedAddress('2002::1', ['2002::/16'])).toBe(false);
    expect(isBlockedAddress('::ffff:8.8.8.8', [], ['::ffff:0:0/96'])).toBe(true);
    expect(isBlockedAddress('64:ff9b::808:808', [], ['8.8.8.8/32'])).toBe(true);
    expect(() => isBlockedAddress('8.8.8.8', ['invalid'])).toThrow();
    expect(() => isBlockedAddress('8.8.8.8', [], ['invalid'])).toThrow();
  });
});
