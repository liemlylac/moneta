import { DiscoveryDocument } from '@moneta/protocol';
import { describe, expect, it } from 'vitest';
import {
  discover,
  MAX_DISCOVERY_BYTES,
  registrationBlock,
  type DiscoveryFetcher,
} from '../src/client/discovery.js';
import { MemoryTrustStore } from '../src/local/trust-store.js';

const key = (fill: number) => `ed25519:${Buffer.alloc(32, fill).toString('base64url')}`;
const base: DiscoveryDocument = {
  serverName: 'example.com',
  apiBase: 'https://moneta.example.net/api/',
  versions: ['v1'],
  capabilities: ['chat', 'future.thing'],
  registration: {
    enabled: true,
    requiresToken: false,
    requiresEmailVerification: true,
    captcha: { provider: 'none' },
  },
  terms: { required: false, documents: [{ name: 'Terms', url: 'https://example.com/t' }] },
  serverKey: key(1),
};
const reply =
  (body: unknown, extra: { status?: number; url?: string } = {}): DiscoveryFetcher =>
  async ({ url }) => ({
    status: 200,
    url,
    body: body instanceof Uint8Array ? body : new TextEncoder().encode(JSON.stringify(body)),
    ...extra,
  });
// A valid document except for one byte that is not UTF-8.
const badUtf8 = new TextEncoder().encode(JSON.stringify(base));
badUtf8[badUtf8.lastIndexOf('T'.charCodeAt(0))] = 0xff;
const code = (name: string) => ({ name: 'DiscoveryError', code: name });
const pinned = async () => {
  const pins = new MemoryTrustStore();
  await discover('example.com', pins, reply(base));
  return { pins, held: await pins.serverPin('example.com') };
};

describe('discover', () => {
  it('asks the typed domain over https and accepts a delegated apiBase', async () => {
    const requests: unknown[] = [];
    const result = await discover(' Example.COM ', new MemoryTrustStore(), (request) => {
      requests.push(request);
      return reply(base)(request);
    });
    const url = 'https://example.com/.well-known/moneta/server';
    expect(requests).toEqual([{ url, maxBytes: MAX_DISCOVERY_BYTES, redirect: 'manual' }]);
    expect(result).toMatchObject({
      status: 'ready',
      server: { apiBase: 'https://moneta.example.net/api', capabilities: new Set(['chat']) },
    });
  });

  it.each(['', 'a.com/x', 'u@a.com', 'https://a.com', 'a.com:443', '127.1'])(
    'refuses the domain %j without a request',
    async (domain) => {
      const fetcher = () => Promise.reject(new Error('must not be called'));
      const result = discover(domain, new MemoryTrustStore(), fetcher);
      await expect(result).rejects.toMatchObject(code('bad_domain'));
    },
  );

  const doc = (patch: object) => reply({ ...base, ...patch });
  it.each<[string, DiscoveryFetcher]>([
    ['unreachable', () => Promise.reject(new Error('offline'))],
    ['bad_status', reply(base, { status: 302 })],
    ['redirected', reply(base, { url: 'https://evil.example/.well-known/moneta/server' })],
    ['too_large', doc({ filler: 'x'.repeat(MAX_DISCOVERY_BYTES) })],
    ['invalid', reply(badUtf8)],
    ['invalid', reply('not a document')],
    ['invalid', doc({ serverKey: 'ed25519:AAAA' })],
    ['invalid', doc({ terms: undefined })],
    ['server_name_mismatch', doc({ serverName: 'other.example' })],
    ['unsupported_version', doc({ versions: ['v2'] })],
    ['insecure_api_base', doc({ apiBase: 'http://moneta.example.net' })],
    ['insecure_api_base', doc({ apiBase: 'https://user:pw@moneta.example.net' })],
    ['insecure_api_base', doc({ apiBase: 'https://moneta.example.net/?' })],
    ['insecure_api_base', doc({ apiBase: 'https://moneta.example.net/#a' })],
  ])('fails with %s and pins nothing new', async (name, fetcher) => {
    const fresh = new MemoryTrustStore();
    await expect(discover('example.com', fresh, fetcher)).rejects.toMatchObject(code(name));
    expect(await fresh.serverPin('example.com')).toBeUndefined();
    const { pins, held } = await pinned();
    await expect(discover('example.com', pins, fetcher)).rejects.toMatchObject(code(name));
    expect(await pins.serverPin('example.com')).toEqual(held);
  });

  it('ignores extras, key order and list order', async () => {
    const { pins } = await pinned();
    const { serverKey, ...rest } = base;
    const same = { extra: 1, serverKey, ...rest, capabilities: ['future.thing', 'chat', 'chat'] };
    const result = await discover('example.com', pins, reply(same));
    expect(result.status).toBe('ready');
    expect(result).not.toHaveProperty('server.extra');
  });

  it.each<Partial<DiscoveryDocument>>([
    { serverKey: key(2) },
    { apiBase: 'https://evil.example' },
    { versions: ['v1', 'v2'] },
    { capabilities: [] },
    { registration: { ...base.registration, requiresEmailVerification: false } },
    { terms: { required: false, documents: [] } },
  ])('gives W7 without apiBase and keeps the pin for %j', async (patch) => {
    const { pins, held } = await pinned();
    const result = await discover('example.com', pins, reply({ ...base, ...patch }));
    expect(result).toMatchObject({
      status: 'changed',
      warning: { code: 'W7', serverName: 'example.com' },
    });
    expect(result).not.toHaveProperty('server');
    expect(await pins.serverPin('example.com')).toEqual(held);
  });

  it('confirms only against the pin the warning was shown for', async () => {
    const { pins } = await pinned();
    const older = await discover('example.com', pins, doc({ serverKey: key(2) }));
    const newer = await discover('example.com', pins, doc({ serverKey: key(3) }));
    if (older.status !== 'changed' || newer.status !== 'changed') throw new Error('no W7');
    await newer.confirm();
    await expect(newer.confirm()).resolves.toMatchObject({ serverName: 'example.com' });
    await expect(older.confirm()).rejects.toMatchObject(code('stale_confirmation'));
    await pins.forgetServer('example.com');
    await expect(newer.confirm()).rejects.toMatchObject(code('stale_confirmation'));
    expect(await pins.serverPin('example.com')).toBeUndefined();
  });
});

describe('registrationBlock', () => {
  const server = (enabled: boolean) =>
    DiscoveryDocument.parse({
      ...base,
      registration: {
        ...base.registration,
        ...{ enabled, requiresToken: true, captcha: { provider: 'turnstile', siteKey: 's' } },
      },
      terms: { required: true, documents: [] },
    });
  const all = { token: 't', captcha: 'c', termsAccepted: true };

  it.each([
    [false, all, 'disabled'],
    [true, { ...all, token: '' }, 'token_required'],
    [true, { ...all, termsAccepted: false }, 'terms_required'],
    [true, { ...all, captcha: '' }, 'captcha_required'],
    [true, all, undefined],
  ])('enabled=%s with %j gives %s', (enabled, given, block) => {
    expect(registrationBlock(server(enabled), given)).toBe(block);
  });

  it('asks for nothing on an open server', () => {
    expect(registrationBlock(base, {})).toBeUndefined();
  });
});
