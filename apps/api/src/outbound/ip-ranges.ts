import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';
import { BUILTIN_BLOCKED_IP_RANGES } from '../config/sections/outbound.js';

// Forms that embed an IPv4 address or are not public: 6to4, IPv4-compatible, IPv4-translated, SRv6.
export const EXTRA_BLOCKED_IP_RANGES = ['2002::/16', '::/96', '::ffff:0:0:0/96', '5f00::/16'];

const builtIn = [...BUILTIN_BLOCKED_IP_RANGES, ...EXTRA_BLOCKED_IP_RANGES].map((range) =>
  ipaddr.parseCIDR(range),
);
const nat64 = ipaddr.IPv6.parse('64:ff9b::');

type Address = ReturnType<typeof ipaddr.parse>;
type Range = ReturnType<typeof ipaddr.parseCIDR>;

function matches(address: Address, ranges: readonly Range[]): boolean {
  return ranges.some(
    ([network, prefix]) => address.kind() === network.kind() && address.match(network, prefix),
  );
}

export function isBlockedAddress(
  address: string,
  extraAllowedCidrs: readonly string[] = [],
  extraBlockedCidrs: readonly string[] = [],
): boolean {
  if (isIP(address) === 0 || address.includes('%')) return true;
  const parsed = ipaddr.parse(address);
  const allowed = extraAllowedCidrs.map((range) => ipaddr.parseCIDR(range));
  const extraBlocked = extraBlockedCidrs.map((range) => ipaddr.parseCIDR(range));
  const blocked = (ip: Address) =>
    !matches(ip, allowed) && (matches(ip, builtIn) || matches(ip, extraBlocked));

  if (blocked(parsed)) return true;
  if (!(parsed instanceof ipaddr.IPv6)) return false;
  if (parsed.isIPv4MappedAddress()) return blocked(parsed.toIPv4Address());
  if (parsed.match(nat64, 96)) {
    return blocked(ipaddr.fromByteArray(parsed.toByteArray().slice(12)));
  }
  return false;
}
