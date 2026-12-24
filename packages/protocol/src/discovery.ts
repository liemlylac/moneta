import { DeviceCert, fromBase64url } from '@moneta/schema';
import { z } from 'zod';

export const DISCOVERY_PATH = '/.well-known/moneta/server';

export const KNOWN_CAPABILITIES = ['sso.google', 'sso.apple', 'chat', 'history.from_join'] as const;
export type Capability = (typeof KNOWN_CAPABILITIES)[number];

export function parseServerKey(text: string): Uint8Array | undefined {
  const [prefix, key, ...rest] = text.split(':');
  if (prefix !== 'ed25519' || key === undefined || rest.length > 0) return undefined;
  const bytes = fromBase64url(key);
  return bytes?.length === 32 ? bytes : undefined;
}

const captcha = z
  .object({
    provider: z.enum(['none', 'hcaptcha', 'turnstile', 'recaptcha']),
    siteKey: z.string().min(1).optional(),
  })
  .refine((c) => c.provider === 'none' || c.siteKey !== undefined, 'siteKey is missing');

export const DiscoveryDocument = z.object({
  serverName: DeviceCert.shape.serverName,
  apiBase: z.url({ protocol: /^https$/, error: 'apiBase must be an https:// URL' }),
  versions: z.array(z.string().regex(/^v[1-9]\d*$/)),
  capabilities: z.array(z.string()),
  registration: z.object({
    enabled: z.boolean(),
    requiresToken: z.boolean(),
    requiresEmailVerification: z.boolean(),
    captcha,
  }),
  terms: z.object({
    required: z.boolean(),
    documents: z.array(z.object({ name: z.string(), url: z.url({ protocol: /^https?$/ }) })),
  }),
  serverKey: z.string().refine((key) => parseServerKey(key) !== undefined, 'bad server key'),
});
export type DiscoveryDocument = z.infer<typeof DiscoveryDocument>;

export function capabilitiesOf(
  doc: Pick<DiscoveryDocument, 'capabilities'>,
): ReadonlySet<Capability> {
  return new Set(KNOWN_CAPABILITIES.filter((known) => doc.capabilities.includes(known)));
}

export function supportsVersion(
  doc: Pick<DiscoveryDocument, 'versions'>,
  version: string,
): boolean {
  return doc.versions.includes(version);
}
