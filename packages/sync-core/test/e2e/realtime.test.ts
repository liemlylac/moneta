import { MemoryKeyStore, generateUserKeys, jwkThumbprint } from '@moneta/crypto';
import { toBase64url } from '@moneta/schema';
import { expect, it, vi } from 'vitest';
import { startRealtime } from '../../src/client/realtime.js';
import { createRequestClient, type HttpRequest } from '../../src/client/request.js';
import { MemoryLocalStore } from '../../src/local/memory-store.js';
import { MemoryTrustStore } from '../../src/local/trust-store.js';
import { MemoryDerivedStore } from '../../src/sync/projection.js';
import { pullLoop } from '../../src/sync/pull.js';

it('requests a device ticket and pulls only from the stored cursor despite forged fields', async () => {
  const apiBase = 'https://api.example.org';
  const keys = new MemoryKeyStore();
  const jkt = toBase64url(jwkThumbprint(await keys.generateSigningKey()));
  const claims = toBase64url(new TextEncoder().encode(JSON.stringify({ cnf: { jkt } })));
  const accessToken = 'e30.' + claims + '.sig';
  const self = { userId: 'u_alice', serverName: 'api.example.org' };
  const send = vi.fn(
    async (_req: HttpRequest) =>
      new Response('{"ticket":"once"}', { headers: { 'content-type': 'application/json' } }),
  );
  const request = createRequestClient({ apiBase, keys, send, saveSession: async () => {} });
  const tokens = { accessToken, refreshToken: 'refresh', expiresIn: 600, provisional: false };
  await request.adoptSession({ ...self, ...tokens });
  const spaceId = '01890a5d-ac96-774b-bcce-b302499b0001';
  const store = new MemoryLocalStore(),
    trust = new MemoryTrustStore();
  const { uek, umk } = generateUserKeys();
  await trust.pin('own', { ...self, umkPub: umk.publicKey });
  await trust.pinSpaceKind(spaceId, 'ledger');
  await store.transact(spaceId, (d) => {
    d.cursor = 7;
    d.syncedAt = 1;
  });
  const pull = vi.fn(async () => ({ entries: [], nextSeq: 7, hasMore: false }));
  const lookup = { held: async () => undefined, fetch: async () => undefined };
  const views = new MemoryDerivedStore();
  const local = { store, trust, views, self, uekSecret: uek.secretKey };
  const run = vi.fn((id: string) =>
    pullLoop({
      spaceId: id,
      ...local,
      ownDevices: new Set(),
      certificates: { read: async () => [], save: async () => {} },
      openEvidence: async () => undefined,
      begin: async () => ({ spaceKind: 'ledger', serverMembers: undefined, pull, lookup }),
      now: () => 2,
      progress: vi.fn(),
      warn: vi.fn(),
      rejected: vi.fn(),
    }),
  );
  let peer!: Parameters<Parameters<typeof startRealtime>[0]['connect']>[1];
  const stop = startRealtime({
    ...{ apiBase, request, spaces: () => [spaceId], pull: run },
    connect: (_url, events) => {
      peer = events;
      return { send: vi.fn(), close: vi.fn() };
    },
  });
  try {
    await vi.waitFor(() => {
      expect(peer).toBeDefined();
    });
    expect(send.mock.calls[0]?.[0]).toMatchObject({
      method: 'POST',
      url: apiBase + '/_moneta/client/v1/realtime/ticket',
      headers: {
        authorization: 'DPoP ' + accessToken,
        dpop: expect.stringMatching(/^.+\..+\..+$/),
      },
    });
    peer.open();
    await Promise.resolve();
    await run.mock.results[0]?.value;
    peer.message(
      JSON.stringify({ type: 'seq', spaceId, seq: 999, records: [{ seq: 999 }], cursor: 999 }),
    );
    await Promise.resolve();
    await run.mock.results[1]?.value;
    const query = expect.objectContaining({ since: 7 });
    expect(pull.mock.calls).toEqual([[query], [query]]);
    expect((await store.read(spaceId)).cursor).toBe(7);
    expect((await views.read(spaceId))?.records.size ?? 0).toBe(0);
  } finally {
    stop();
  }
});
