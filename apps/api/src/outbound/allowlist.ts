import { isIP } from 'node:net';
import type { OutboundConfig } from '../config/sections/outbound.js';
import { canonicalHost } from '../config/sections/server.js';
import { isBlockedAddress } from './ip-ranges.js';

type HostMatch = { ok: true; host: string; port: number; entry: string };
type HostReason = 'purpose_disabled' | 'host_not_allowed' | 'port';
type Result<Reason = HostReason> = HostMatch | { ok: false; reason: Reason };
export function compileAllowList(entries: readonly string[]): (url: URL) => Result {
  const rules = entries.map((entry) => {
    if (entry === '*') return { entry, host: '*', port: 443, wildcard: false };
    const wildcard = entry.startsWith('*.');
    const canonical = canonicalHost(wildcard ? entry.slice(2) : entry);
    if (canonical === null) throw new RangeError('Invalid outbound allow-list entry');
    const [host = '', port = '443'] = canonical.split(':');
    if (wildcard && isIP(host)) throw new RangeError('Invalid outbound wildcard');
    return { entry, host, port: Number(port), wildcard };
  });

  return (url) => {
    if (rules.length === 0) return { ok: false, reason: 'purpose_disabled' };
    const host = url.hostname.replace(/^\[(.*)\]$/, '$1');
    const literal = isIP(host) !== 0;
    if (!literal && canonicalHost(host) === null) return { ok: false, reason: 'host_not_allowed' };

    const port = Number(url.port || 443);
    let hostMatched = false;
    for (const rule of rules) {
      const matches = rule.wildcard
        ? !literal && host.endsWith(`.${rule.host}`)
        : rule.host === '*' || rule.host === host;
      if (!matches) continue;
      if (port === rule.port) return { ok: true, host, port, entry: rule.entry };
      hostMatched = true;
    }
    return { ok: false, reason: hostMatched ? 'port' : 'host_not_allowed' };
  };
}

export class UnknownPurposeError extends Error {
  constructor() {
    super('Unknown outbound purpose');
    this.name = 'UnknownPurposeError';
  }
}

const PURPOSES = ['pusher', 'federation', 'sso', 'captcha', 'error_reporting'] as const;

export class OutboundPolicy {
  private readonly lists: Map<string, ReturnType<typeof compileAllowList>>;

  constructor(private readonly config: OutboundConfig) {
    this.lists = new Map(
      PURPOSES.map((purpose) => [purpose, compileAllowList(config[purpose].allow)]),
    );
  }

  check(
    purpose: string,
    input: string | URL,
  ): Result<HostReason | 'scheme' | 'credentials_in_url' | 'fragment'> {
    const match = this.lists.get(purpose);
    if (!match) throw new UnknownPurposeError();
    const url = typeof input === 'string' ? URL.parse(input) : input;
    if (url?.protocol !== 'https:') return { ok: false, reason: 'scheme' };
    const rawAuthority =
      typeof input === 'string'
        ? /^https:[/\\]*([^/\\?#]*)/i.exec(input.replace(/[\t\r\n]/g, '').trim())?.[1]
        : undefined;
    if (url.username || url.password || rawAuthority?.includes('@')) {
      return { ok: false, reason: 'credentials_in_url' };
    }
    if (url.href.includes('#')) return { ok: false, reason: 'fragment' };
    return match(url);
  }

  isBlockedAddress(purpose: string, address: string): boolean {
    const key = PURPOSES.find((key) => key === purpose);
    if (!key) throw new UnknownPurposeError();
    return isBlockedAddress(
      address,
      this.config[key].allow_private_networks,
      this.config.blocked_ip_ranges,
    );
  }
}
