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
  const save = vi.fn(async (c: AdmittedCert) => {
    held.push(c);
  });
  const certificates = { read: async () => held, save };
  const pages: C.RecordEnvelope[][] = [];
  const pull = vi.fn(async ({ since = 0 }: { since?: number; before?: number }) => {
    const records = (pages.shift() ?? []).map((record, i) => {
      const { deleted: _deleted, ...row } = encodePushRecord(record, false);
      return { ...row, seq: since + i + 1, updatedAt: new Date(0).toISOString(), deletedAt: null };
    });
    return decodePage(
      { records, nextSeq: since + records.length, hasMore: pages.length > 0 },
      spaceId,
    );
  });
  const fetch = vi.fn(async () => alice.ctx);
  const lookup = { held: async () => undefined, fetch };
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
  return { ...options, pages, pull, fetch, run: () => pullLoop(options) };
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
