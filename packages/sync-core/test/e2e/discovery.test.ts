import { DISCOVERY_PATH } from '@moneta/protocol';
import { expect, it } from 'vitest';
import { discover, type DiscoveryFetcher } from '../../src/client/discovery.js';
import { MemoryTrustStore } from '../../src/local/trust-store.js';
import { reduceWarnings, type WarningState } from '../../src/local/warnings.js';

it('keeps a self-hosted server pinned across logout and restart until it is forgotten', async () => {
  const served = {
    serverName: 'home.example:8443',
    apiBase: 'https://api.host.example',
    versions: ['v1'],
    capabilities: ['chat'],
    registration: {
      ...{ enabled: false, requiresToken: false, requiresEmailVerification: false },
      captcha: { provider: 'none' },
    },
    terms: { required: false, documents: [] },
    serverKey: `ed25519:${Buffer.alloc(32, 7).toString('base64url')}`,
  };
  const fetcher: DiscoveryFetcher = async ({ url }) => {
    const found = url === `https://home.example:8443${DISCOVERY_PATH}`;
    const body = new TextEncoder().encode(JSON.stringify(served));
    return { status: found ? 200 : 404, url, body };
  };
  const store = new MemoryTrustStore();
  const run = () => discover('home.example:8443', store, fetcher);

  expect(await run()).toMatchObject({ status: 'ready', server: { apiBase: served.apiBase } });
  await store.wipeUser();
  served.serverKey = `ed25519:${Buffer.alloc(32, 8).toString('base64url')}`;

  const changed = await run();
  if (changed.status !== 'changed') throw new Error('expected W7');
  const event = { type: 'emit', warning: changed.warning } as const;
  const state: WarningState = reduceWarnings(new Map(), event);
  expect([...state.values()].map(({ details }) => details.blocks)).toEqual(['login']);
  expect((await run()).status).toBe('changed'); // cancelled: it warns again

  await changed.confirm();
  expect((await run()).status).toBe('ready');

  await store.forgetServer('home.example:8443');
  served.serverKey = `ed25519:${Buffer.alloc(32, 9).toString('base64url')}`;
  expect((await run()).status).toBe('ready');
});
