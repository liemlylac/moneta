import { toBase64url } from '@moneta/schema';
import { expect, it } from 'vitest';
import * as S from '../src/index.js';

const key = toBase64url(new Uint8Array(32).fill(9));
const registration = {
  ...{ enabled: true, requiresToken: false, requiresEmailVerification: true },
  captcha: { provider: 'turnstile', siteKey: 'k' },
};
const doc = {
  serverName: 'example.com',
  apiBase: 'https://moneta.example.com',
  versions: ['v1'],
  capabilities: ['chat', 'sso.apple', 'teleport'],
  registration,
  terms: { required: true, documents: [{ name: 'Terms', url: 'https://example.com/terms' }] },
  serverKey: `ed25519:${key}`,
};
const ok = (value: unknown) => S.DiscoveryDocument.safeParse(value).success;

it('reads the document and drops unknown top-level keys', () => {
  expect(S.DISCOVERY_PATH).toBe('/.well-known/moneta/server');
  expect(S.DiscoveryDocument.parse({ ...doc, supportUrl: 'x' })).toEqual(doc);
  const none = { ...registration, captcha: { provider: 'none' } };
  expect(ok({ ...doc, registration: none })).toBe(true);
});

it('needs every reserved key', () => {
  for (const name of Object.keys(doc)) expect(ok({ ...doc, [name]: undefined })).toBe(false);
});

it.each<[string, unknown[]]>([
  ['serverName', ['Example.com', 'example.com:443']],
  ['apiBase', ['http://moneta.example.com', 'ftp://example.com', 'moneta.example.com']],
  ['versions', [['1'], ['v0'], ['v01'], 'v1']],
  ['capabilities', [[1], 'chat']],
  ['serverKey', [key, `rsa:${key}`, 'ed25519:', `ed25519:${key}A`, `ed25519:${key}:x`]],
  [
    'registration',
    [
      { ...registration, enabled: 'yes' },
      { ...registration, captcha: { provider: 'turnstile' } },
      { ...registration, captcha: { provider: 'turnstile', siteKey: '' } },
      { ...registration, captcha: { provider: 'other', siteKey: 'k' } },
    ],
  ],
  ['terms', [{ required: true }, { required: true, documents: [{ name: 'T', url: 'data:,x' }] }]],
])('rejects a bad %s', (name, values) => {
  for (const value of values) expect(ok({ ...doc, [name]: value })).toBe(false);
});

it('parses the server key', () => {
  expect(S.parseServerKey(`ed25519:${key}`)).toEqual(new Uint8Array(32).fill(9));
  const short = toBase64url(new Uint8Array(31));
  for (const bad of [key, `ed25519:${short}`, `x25519:${key}`, `ed25519:${key}=`])
    expect(S.parseServerKey(bad)).toBeUndefined();
});

it('keeps the known capabilities and the served versions', () => {
  expect(S.KNOWN_CAPABILITIES).toEqual(['sso.google', 'sso.apple', 'chat', 'history.from_join']);
  expect([...S.capabilitiesOf(doc)]).toEqual(['sso.apple', 'chat']);
  expect(S.capabilitiesOf({ capabilities: ['teleport'] }).size).toBe(0);
  expect(S.supportsVersion(doc, 'v1')).toBe(true);
  expect(S.supportsVersion(doc, 'v2')).toBe(false);
});
