import { lookup } from 'node:dns/promises';
import type { LookupAddress } from 'node:dns';
import { addAbortListener } from 'node:events';
import { isIP, type LookupFunction } from 'node:net';
import { Agent, ProxyAgent } from 'undici';
import type { OutboundPolicy } from './allowlist.js';

type Refusal = Extract<ReturnType<OutboundPolicy['check']>, { ok: false }>['reason'];

export class OutboundRefusedError extends Error {
  constructor(readonly reason: Refusal | 'path_not_allowed' | 'blocked_address') {
    super(reason);
    this.name = 'OutboundRefusedError';
  }
}

export type Resolver = (host: string) => Promise<readonly LookupAddress[]>;

async function resolve(
  host: string,
  blocked: (address: string) => boolean,
  resolver: Resolver,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const family = isIP(host);
  const [first, ...rest] = family
    ? [{ address: host, family }]
    : await lookupBeforeDeadline(host, resolver, signal);

  if (!first) throw new Error('Outbound DNS returned no addresses');
  const addresses = [first, ...rest] as const;
  if (addresses.some(({ address, family }) => isIP(address) !== family || blocked(address))) {
    throw new OutboundRefusedError('blocked_address');
  }
  return [{ ...first }, ...rest.map((address) => ({ ...address }))] as const;
}

async function lookupBeforeDeadline(host: string, resolver: Resolver, signal: AbortSignal) {
  let listener: ReturnType<typeof addAbortListener> | undefined;
  try {
    return await Promise.race([
      new Promise<never>((_, reject) => {
        listener = addAbortListener(signal, () => {
          const reason: unknown = signal.reason;
          reject(
            reason instanceof Error ? reason : new Error('Outbound DNS aborted', { cause: reason }),
          );
        });
      }),
      resolver(host),
    ]);
  } finally {
    listener?.[Symbol.dispose]();
  }
}

function pinnedLookup(addresses: readonly LookupAddress[]): LookupFunction {
  return (_host, options, callback) => {
    const candidates = addresses.filter(
      ({ family }) => !options.family || family === options.family,
    );
    const first = candidates[0];
    if (first === undefined) {
      callback(new Error('Outbound DNS returned no addresses for the socket family'), '', 0);
    } else if (options.all) {
      callback(null, candidates);
    } else {
      callback(null, first.address, first.family);
    }
  };
}

function hostname(url: URL): string {
  return url.hostname.replace(/^\[(.*)\]$/, '$1');
}

export async function createTransport(
  url: URL,
  proxy: URL | undefined,
  blocked: (address: string) => boolean,
  signal: AbortSignal,
  options: { timeout: number; maxResponseSize: number; ca?: string | Buffer | undefined },
  resolver: Resolver = (host) => lookup(host, { all: true }),
) {
  const host = hostname(url);
  const addresses = await resolve(host, blocked, resolver, signal);
  const { ca, timeout, maxResponseSize } = options;
  const tls = { ca, signal, timeout, rejectUnauthorized: true };
  const limits = { connections: 1, headersTimeout: timeout, bodyTimeout: timeout, maxResponseSize };
  if (!proxy) {
    return {
      url,
      dispatcher: new Agent({ ...limits, connect: { ...tls, lookup: pinnedLookup(addresses) } }),
    };
  }

  const proxyAddresses = await resolve(hostname(proxy), blocked, resolver, signal);
  const address = addresses[0].address;
  const endpoint = new URL(url);
  endpoint.hostname = isIP(address) === 6 ? `[${address}]` : address;
  return {
    url: endpoint,
    dispatcher: new ProxyAgent({
      ...limits,
      uri: proxy.href,
      proxyTls: { ...tls, lookup: pinnedLookup(proxyAddresses) },
      requestTls: { ...tls, servername: isIP(host) ? undefined : host },
    }),
  };
}
