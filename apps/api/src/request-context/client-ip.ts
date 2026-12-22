import type { IncomingHttpHeaders } from 'node:http';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';

export interface ProxiedRequest {
  socket: { remoteAddress?: string | undefined; encrypted?: boolean };
  headers: IncomingHttpHeaders;
}

/** Canonical form, IPv4-mapped IPv6 as IPv4; `undefined` when `text` is not a bare IP address. */
function normalizeIp(text: string): string | undefined {
  if (isIP(text) === 0) return undefined;
  const address = ipaddr.parse(text);
  const mapped = address instanceof ipaddr.IPv6 && address.isIPv4MappedAddress();
  return (mapped ? address.toIPv4Address() : address).toString();
}

function isTrusted(ip: string, trustedProxies: readonly string[]): boolean {
  const address = ipaddr.parse(ip);
  return trustedProxies.some((cidr) => {
    let [network, prefix] = ipaddr.parseCIDR(cidr);
    // Addresses are compared unmapped, so a range written in mapped form has to be too.
    if (network instanceof ipaddr.IPv6 && network.isIPv4MappedAddress() && prefix >= 96) {
      [network, prefix] = [network.toIPv4Address(), prefix - 96];
    }
    return address.kind() === network.kind() && address.match(network, prefix);
  });
}

function peerIp({ socket }: ProxiedRequest): string | undefined {
  // A link-local peer carries a zone id (`fe80::1%eth0`).
  return normalizeIp(socket.remoteAddress?.split('%')[0] ?? '');
}

function forwarded(header: string | string[] | undefined): string[] {
  // `String` joins a repeated header with commas.
  return String(header ?? '')
    .split(',')
    .map((entry) => entry.trim());
}

/** `undefined` when the socket has no IP peer (a Unix socket, or one already destroyed). */
export function resolveClientIp(
  request: ProxiedRequest,
  trustedProxies: readonly string[],
): string | undefined {
  let client = peerIp(request);
  if (client === undefined || !isTrusted(client, trustedProxies)) return client;
  for (const entry of forwarded(request.headers['x-forwarded-for']).reverse()) {
    const hop = entry.includes('%') ? undefined : normalizeIp(entry);
    // Nothing left of an unreadable entry can be attributed to a trusted proxy.
    if (hop === undefined) break;
    client = hop;
    if (!isTrusted(hop, trustedProxies)) break;
  }
  return client;
}

export function resolveClientProto(
  request: ProxiedRequest,
  trustedProxies: readonly string[],
): 'http' | 'https' {
  const direct = request.socket.encrypted ? 'https' : 'http';
  const peer = peerIp(request);
  if (peer === undefined || !isTrusted(peer, trustedProxies)) return direct;
  // Only the last value is certainly the proxy's; earlier ones may come from the client.
  const proto = forwarded(request.headers['x-forwarded-proto']).at(-1)?.toLowerCase();
  return proto === 'http' || proto === 'https' ? proto : direct;
}
