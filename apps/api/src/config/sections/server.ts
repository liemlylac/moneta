import { isIPv4 } from 'node:net';
import { domainToASCII } from 'node:url';
import { z } from 'zod';
import { cidr } from '../units.js';

/** Canonical `host[:port]` (crypto-spec § Field types), or null if `input` is not one. */
export function canonicalHost(input: string): string | null {
  // The URL parser behind domainToASCII would silently drop or decode these.
  if (/[\s/\\@?#%]/.test(input)) return null;
  const [, name = input, port] = /^([^:]*):([0-9]+)$/.exec(input) ?? [];
  const host = domainToASCII(name);
  // Same alphabet as packages/crypto, which cannot verify identities outside it (so no IPv6).
  if (!/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(host) || host.includes('..')) return null;
  // `2024` or `0x7f.1` would silently become another server's address.
  if (isIPv4(host) && host !== name) return null;
  if (port === undefined) return host;
  const number = Number(port);
  if (number < 1 || number > 65535) return null;
  return number === 443 ? host : `${host}:${String(number)}`;
}

const serverName = z.string().transform((input, ctx) => {
  const host = canonicalHost(input);
  if (host !== null) return host;
  ctx.addIssue({
    code: z.ZodIssueCode.custom,
    message: 'expected a host name or IPv4 address with an optional :port, without scheme or path',
  });
  return z.NEVER;
});

const urlWith = (...protocols: string[]) =>
  z
    .string()
    .refine(
      (value) => URL.canParse(value) && protocols.includes(new URL(value).protocol),
      `expected a ${protocols.join(' or ')} URL`,
    );

export const serverSchema = z
  .object({
    server_name: serverName,
    public_base_url: urlWith('https:').optional(),
    web_client_url: urlWith('https:', 'http:').nullable().default(null),
    serve_discovery: z.boolean().default(true),
    discovery_extra: z.record(z.unknown()).default({}),
    admin_contact: z.string().nullable().default(null),
    disabled: z.boolean().default(false),
    disabled_message: z.string().default('This server is temporarily unavailable.'),
    signing_key_path: z.string().min(1).default('/data/signing.key'),
    old_signing_keys: z
      .record(
        z
          .object({ key: z.string().min(1), expired_at: z.string().datetime({ offset: true }) })
          .strict(),
      )
      .default({}),
    trusted_proxies: z.array(cidr()).default([]),
    request_id_header: z
      .string()
      .regex(/^[!#$%&'*+.^_`|~A-Za-z0-9-]+$/, 'expected an HTTP header name')
      .nullable()
      .default(null),
  })
  .strict()
  .transform((server) => ({
    ...server,
    public_base_url: server.public_base_url ?? `https://${server.server_name}`,
  }));

export type ServerConfig = z.infer<typeof serverSchema>;

// signing_key_path is deliberately absent: the server creates that file, so it stays a path.
export const secretPaths: readonly string[] = [];
