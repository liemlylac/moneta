import { z } from 'zod';
import { cidr, duration } from '../units.js';
import { canonicalHost } from './server.js';

export const BUILTIN_BLOCKED_IP_RANGES: readonly string[] = Object.freeze([
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/4',
  '240.0.0.0/4',
  '::/128',
  '::1/128',
  '64:ff9b:1::/48',
  '100::/64',
  '2001:2::/48',
  '2001:db8::/32',
  '3fff::/20',
  'fc00::/7',
  'fe80::/10',
  'fec0::/10',
  'ff00::/8',
]);

function canonicalEntry(entry: string): string | null {
  if (entry === '*') return entry;
  const wildcard = entry.startsWith('*.');
  const host = canonicalHost(wildcard ? entry.slice(2) : entry);
  return host === null || !wildcard ? host : `*.${host}`;
}

const allowEntry = z.string().transform((entry, ctx) => {
  const canonical = canonicalEntry(entry);
  if (canonical !== null) return canonical;
  ctx.addIssue({
    code: 'custom',
    message: 'expected host[:port], *.domain[:port] or "*"',
  });
  return z.NEVER;
});

const purpose = z
  .object({
    // No default host: deployment identifiers are configuration, never code (INVARIANT #25).
    allow: z.array(allowEntry).default([]),
    allow_private_networks: z.array(cidr()).default([]),
    timeout: duration()
      .prefault('10s')
      .refine((ms) => ms > 0, 'must be greater than zero'),
  })
  .strict()
  .prefault({});

const proxy = z
  .object({
    https: z
      .string()
      .refine(
        (url) => URL.canParse(url) && ['http:', 'https:'].includes(new URL(url).protocol),
        'expected an http: or https: URL',
      ),
    no_proxy: z.array(z.string().min(1)).default([]),
  })
  .strict();

export const outboundSchema = z
  .object({
    pusher: purpose,
    federation: purpose,
    sso: purpose,
    captcha: purpose,
    error_reporting: purpose,
    proxy: proxy.nullable().default(null),
    blocked_ip_ranges: z
      .array(cidr())
      .default([])
      .transform((extra) => [...new Set([...BUILTIN_BLOCKED_IP_RANGES, ...extra])]),
  })
  .strict()
  .prefault({});

export type OutboundConfig = z.infer<typeof outboundSchema>;

export const secretPaths: readonly string[] = [];
