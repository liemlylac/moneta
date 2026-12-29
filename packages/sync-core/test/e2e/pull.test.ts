import { encodePushRecord } from '@moneta/protocol';
import { toBase64url } from '@moneta/schema';
import { MemoryTrustStore, type SpaceKind } from '../../src/local/trust-store.js';
import { pullLoop } from '../../src/sync/pull.js';
import { decodePage } from '../../src/sync/wire-pages.js';
import type { AdmittedCert } from '../../src/sync/directory.js';
import * as C from '@moneta/crypto';
import { expect, it, vi } from 'vitest';
import { MemoryLocalStore } from '../../src/local/memory-store.js';
import * as P from '../../src/sync/projection.js';
const id = (n: number) => `01890a5d-ac96-774b-bcce-b302499b000${String(n)}`;
async function person(name: string, n: number) {
  const user = { userId: `u_${name}`, serverName: 'a.example' };
  const { uek, umk } = C.generateUserKeys();
  const store = new C.MemoryKeyStore();
  const deviceId = id(n);
  const dskPub = C.publicKeyFromJwk(await store.generateSigningKey());
  const cert = { ...user, deviceId, dskPub, securityLevel: 'software' as const, createdAt: 1 };
  const binding = { ...user, uekPub: uek.publicKey };
  const uekBindingSig = C.signObject(C.uekBindingCodec, binding, umk.secretKey);
  const recipient = { ...binding, uekBindingSig, umkPub: umk.publicKey, trust: 'pinned' as const };
  const certSig = C.signObject(C.deviceCertCodec, cert, umk.secretKey);
  const revocation = { user, devices: new Map() };
  const author = { ...user, umkPub: umk.publicKey, trust: 'pinned' as const };
  const ctx = { cert, certSig, revocation, author };
  return { umk, user, uek, ctx, recipient, w: { store, deviceId, user } };
}
const alice = await person('alice', 1);
const spaceId = id(0);
const recordId = id(5);
const counters = { devSeq: 0, prevHash: C.GENESIS_PREV_HASH };
const g = await C.buildGenesis(alice.w, { spaceId, counters, seen: {} }, alice.recipient);
const parent = C.chainLinkOf(g.records.at(-1) as C.RecordEnvelope);
const money = { amount: 5, currency: 'VND', occurredAt: 1 };
const payload = { kind: 'transaction', ...money, attachments: [] };
const inner = { payload, deleted: false, seen: {}, keyringHead: C.keyringHeadOf(parent) };
const fields = { spaceId, recordId, epoch: 0, schemaVersion: 1, version: 1 };
const device = { authorDeviceId: alice.w.deviceId, devSeq: g.counters.devSeq + 1 };
const header = { ...fields, ...device, prevHash: g.counters.prevHash };
const v1 = await C.encryptRecord(header, inner, g.ek, alice.w.store);
const link = C.chainLinkOf(v1);
const prevHash = C.recordHash(link, link.nonce, link.ciphertextHash);
const edit = { ...header, version: 2, devSeq: header.devSeq + 1, prevHash };
const v2 = await C.encryptRecord(edit, inner, g.ek, alice.w.store);
const deviceId = alice.w.deviceId;
const umkPub = alice.umk.publicKey;
const revocation: C.DeviceRevocation = {
  ...alice.user,
  deviceId,
  reason: 'compromised',
  revokedAt: 1,
  cutoffs: [{ spaceId, devSeq: header.devSeq }],
};
const signature = C.signObject(C.deviceRevocationCodec, revocation, alice.umk.secretKey);
const base = [...g.records, v1];
async function setup(spaceKind: SpaceKind = 'ledger') {
  const trust = new MemoryTrustStore();
  await trust.pin('own', { ...alice.user, umkPub });
  await trust.pinSpaceKind(spaceId, spaceKind);
  const store = new MemoryLocalStore(),
    views = new P.MemoryDerivedStore();
  const held: AdmittedCert[] = [];
  const save = vi.fn(async (c: readonly AdmittedCert[]) => {
    held.push(...c);
  });
  const certificates = { read: async () => held, save };
  const superseded = new Set<C.RecordEnvelope>();
  const pages: C.RecordEnvelope[][] = [];
  const pull = vi.fn(async ({ since = 0 }: { since?: number; before?: number }) => {
    const records = (pages.shift() ?? []).map((record, i) => {
      const { deleted: _deleted, ...row } = encodePushRecord(record, false);
      if (superseded.has(record)) {
        const { ciphertext: _ciphertext, ...stub } = row;
        return {
          ...stub,
          seq: since + i + 1,
          supersededAt: new Date(0).toISOString(),
          ciphertextHash: toBase64url(C.stubOf(record).ciphertextHash),
        };
      }
      return { ...row, seq: since + i + 1, updatedAt: new Date(0).toISOString(), deletedAt: null };
    });
    return decodePage(
      { records, nextSeq: since + records.length, hasMore: pages.length > 0 },
      spaceId,
    );
  });
  const fetch = vi.fn(async (_id: string) => alice.ctx);
  const lookup = {
    held: async () => undefined,
    async fetch(id: string) {
      const ctx = await fetch(id);
      await certificates.save([
        { cert: ctx.cert, certSig: ctx.certSig, umkPub: ctx.author.umkPub },
      ]);
      return ctx;
    },
  };
  const begin = vi.fn(async () => ({ spaceKind, serverMembers: undefined, pull, lookup }));
  const ports = { spaceId, store, views, trust, certificates, begin };
  const options = {
    ...ports,
    ownDevices: new Set([deviceId]),
    self: alice.user,
    uekSecret: alice.uek.secretKey,
    openEvidence: async () => undefined,
    now: () => 1,
    progress: vi.fn(),
    warn: vi.fn(),
    rejected: vi.fn(),
  };
  return { ...options, superseded, pages, pull, fetch, run: () => pullLoop(options) };
}
it('holds the version guard and trust across a stale full pass', async () => {
  const o = await setup();
  o.pages.push(base, [v2]);
  await o.run();
  expect((await o.views.read(spaceId))?.records.get(recordId)?.version).toBe(2);
  await o.store.transact(spaceId, (d) => {
    d.syncedAt = null;
  });
  const other = { ...revocation, deviceId: id(9) };
  const sig = C.signObject(C.deviceRevocationCodec, other, alice.umk.secretKey);
  await o.trust.addRevocation({ revocation: other, signature: sig }, umkPub);
  o.pages.push(base);
  await o.run();
  expect(o.pull).toHaveBeenLastCalledWith({ since: 0, limit: 500 });
  const data = await o.store.read(spaceId);
  expect(data.versions.get(recordId)?.version).toBe(2);
  expect(data.winners.get(recordId)?.record.version).toBe(2);
  expect((await o.trust.signed()).revocations[0]?.revocation).toEqual(other);
  expect((await o.trust.getPin('own', alice.user))?.umkPub).toEqual(umkPub);
  expect(o.fetch).toHaveBeenCalledTimes(1);
});
it.each([true, false])('checks held cutoff on first fetch and reuse, paged %s', async (paged) => {
  const o = await setup();
  await o.trust.addRevocation({ revocation, signature }, umkPub);
  if (paged) o.pages.push(base, [v2]);
  else o.pages.push([...base, v2]);
  await o.run();
  const data = await o.store.read(spaceId);
  expect(data.winners.get(recordId)?.record.version).toBe(1);
  expect((await o.views.read(spaceId))?.records.get(recordId)?.version).toBe(1);
  expect([...data.rejected.values()]).toContainEqual(
    expect.objectContaining({ reason: 'revoked_device' }),
  );
});
it('replays personal evidence and rebuilds before reconnecting', async () => {
  const o = await setup('personal');
  const payload = {
    kind: 'device_revocation',
    object: revocation,
    signature: toBase64url(signature),
  };
  const copy = await C.encryptRecord(header, { ...inner, payload }, g.ek, alice.w.store);
  o.pages.push([...g.records, copy]);
  o.progress.mockImplementation((event) => {
    if (event.type === 'checked') throw Error('stop');
  });
  await expect(o.run()).rejects.toThrow('stop');
  expect((await o.store.read(spaceId)).cursor).toBe(base.length);
  expect((await o.trust.signed()).revocations).toEqual([]);
  o.begin.mockRejectedValueOnce(Error('offline'));
  await expect(o.run()).rejects.toThrow('offline');
  expect((await o.trust.signed()).revocations[0]?.revocation).toEqual(revocation);
  expect((await o.views.read(spaceId))?.revision).toBe((await o.store.read(spaceId)).revision);
});
it('stops before commit when certificate storage fails', async () => {
  const o = await setup();
  o.pages.push(base);
  o.certificates.save.mockRejectedValueOnce(Error('disk'));
  await expect(o.run()).rejects.toThrow('disk');
  expect((await o.store.read(spaceId)).revision).toBe(0);
});
it('makes one full pass for a persistent signed gap', async () => {
  const o = await setup();
  const gap = [...g.records, v2];
  o.pages.push(gap);
  expect((await o.run()).complete).toBe(false);
  expect(o.pull.mock.calls.map(([q]) => q.since)).toEqual([0, 0]);
  expect(o.warn).toHaveBeenCalledWith(
    expect.objectContaining({ code: 'W5', deviceIds: [deviceId] }),
  );
});

const bob = await person('bob', 2);
it('refreshes cached cutoffs when fetching another device', async () => {
  const o = await setup();
  const foreign = await C.encryptRecord(
    { ...header, authorDeviceId: bob.w.deviceId },
    inner,
    g.ek,
    bob.w.store,
  );
  o.fetch
    .mockImplementationOnce(async () => alice.ctx)
    .mockImplementationOnce(async () => {
      await o.trust.addRevocation({ revocation, signature }, umkPub);
      return bob.ctx;
    });
  o.pages.push(base, [foreign, v2]);
  await o.run();
  expect(o.fetch).toHaveBeenCalledWith(bob.w.deviceId);
  const data = await o.store.read(spaceId);
  expect(data.winners.get(recordId)?.record.version).toBe(1);
  expect([...data.rejected.values()]).toContainEqual(
    expect.objectContaining({ reason: 'revoked_device' }),
  );
});
it('waits for the last full page before escalating a signed gap', async () => {
  const o = await setup();
  await o.store.transact(spaceId, (d) => {
    d.cursor = 20;
    d.syncedAt = null;
  });
  o.pages.push([...g.records, v2], [v1]);
  expect((await o.run()).complete).toBe(true);
  expect(o.warn).not.toHaveBeenCalledWith(
    expect.objectContaining({ code: 'W5', badgeOnly: false }),
  );
  expect((await o.store.read(spaceId)).cursor).toBe(20);
});
it('leaves a signed chat gap for older history', async () => {
  const o = await setup('chat');
  const records = [v2, ...g.records.slice().reverse()].map((r, i) => {
    const { deleted: _deleted, ...row } = encodePushRecord(r, false);
    return { ...row, seq: 10 - i, updatedAt: new Date(0).toISOString(), deletedAt: null };
  });
  const nextSeq = 10 - g.records.length;
  o.pull.mockResolvedValueOnce(decodePage({ records, nextSeq, hasMore: true }, spaceId));
  expect(await o.run()).toEqual({ complete: false, before: nextSeq });
  expect(o.pull.mock.calls).toEqual([
    [{ before: Number.MAX_SAFE_INTEGER, limit: 50 }],
    [{ since: 10, limit: 500 }],
  ]);
});
const contact = {
  kind: 'contact',
  ...bob.user,
  umkPub: toBase64url(bob.umk.publicKey),
  verified: false,
  pinnedAt: 1,
};
function after(record: C.RecordEnvelope) {
  const l = C.chainLinkOf(record);
  return { ...edit, prevHash: C.recordHash(l, l.nonce, l.ciphertextHash) };
}
it.each([false, true])('defers revocations until later contacts, restart %s', async (restart) => {
  const o = await setup('personal');
  o.pages.push([...g.records]);
  await o.run();
  const object = { ...revocation, deviceId: id(9) };
  const evidence = vi.spyOn(o.trust, 'addEvidence');
  const revoke = vi.spyOn(o.trust, 'addRevocation');
  const sig = C.signObject(C.deviceRevocationCodec, object, alice.umk.secretKey);
  const payload = { kind: 'device_revocation', object, signature: toBase64url(sig) };
  const first = await C.encryptRecord(header, { ...inner, payload }, g.ek, alice.w.store);
  const later = await C.encryptRecord(
    { ...after(first), recordId: id(6), version: 1 },
    { ...inner, payload: contact },
    g.ek,
    alice.w.store,
  );
  o.pages.push([first], [later]);
  if (restart) {
    o.progress.mockImplementation((e) => {
      if (e.type === 'checked') throw Error('stop');
    });
    await expect(o.run()).rejects.toThrow('stop');
    expect((await o.store.read(spaceId)).syncedAt).toBeNull();
    o.progress.mockReset();
    o.pages.unshift([...g.records, first]);
  }
  await o.run();
  expect(evidence).toHaveBeenCalledBefore(revoke);
  expect(o.rejected).not.toHaveBeenCalled();
  expect((await o.trust.signed()).revocations.map((r) => r.revocation)).toEqual([object]);
});
it('reports the reason for a rejected personal contact', async () => {
  const o = await setup('personal');
  const payload = { ...contact, ...alice.user };
  const copy = await C.encryptRecord(header, { ...inner, payload }, g.ek, alice.w.store);
  o.pages.push([...g.records, copy]);
  await o.run();
  expect(o.rejected).toHaveBeenCalledWith(
    expect.objectContaining({ kind: 'contact', reason: 'own_user' }),
  );
  expect((await o.trust.signed()).evidence).toEqual([]);
});
it('opens prior contact evidence to recognize a later deletion', async () => {
  const o = await setup('personal');
  const copy = await C.encryptRecord(header, { ...inner, payload: contact }, g.ek, alice.w.store);
  await o.trust.addEvidence(copy);
  const deletion = await C.encryptRecord(
    after(copy),
    { ...inner, payload: null, deleted: true },
    g.ek,
    alice.w.store,
  );
  o.superseded.add(copy);
  o.pages.push([...g.records, copy, deletion]);
  await pullLoop({ ...o, openEvidence: async () => contact });
  expect([...(await o.store.read(spaceId)).rejected.values()].map((r) => r.reason)).toEqual([]);
  expect((await o.store.read(spaceId)).winners.get(recordId)?.record.version).toBe(2);
  expect((await o.trust.signed()).evidence.map((c) => c.version)).toEqual([1, 2]);
});
