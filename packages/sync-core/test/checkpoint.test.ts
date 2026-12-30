import { checkpoint } from '../src/sync/checkpoint.js';
import * as C from '@moneta/crypto';
import { expect, it, vi } from 'vitest';
import { MemoryLocalStore } from '../src/local/memory-store.js';
import { applyEntries } from '../src/sync/apply-records.js';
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
  const ctx = {
    cert,
    certSig: C.signObject(C.deviceCertCodec, cert, umk.secretKey),
    revocation: { user, devices: new Map() },
    author: { ...user, umkPub: umk.publicKey, trust: 'pinned' as const },
  };
  return { user, uek, ctx, recipient, w: { store, deviceId, user } };
}
const spaceId = id(0);
async function setup() {
  const a = await person('alice', 1);
  const { deviceId, store: signer } = a.w;
  const g = await C.buildGenesis(
    a.w,
    { spaceId, counters: { devSeq: 0, prevHash: C.GENESIS_PREV_HASH }, seen: {} },
    a.recipient,
  );
  const store = new MemoryLocalStore();
  const known = () => Promise.resolve(a.ctx);
  const s = {
    store,
    spaceId,
    deviceId,
    signer,
    self: a.user,
    lookup: { held: known, fetch: known },
    now: 1,
    ownDevices: new Set([deviceId]),
    uekSecret: a.uek.secretKey,
    spaceKind: 'ledger' as const,
    fullResync: true,
    isRevoked: () => false,
  };
  const { replay } = await applyEntries({
    ...s,
    entries: g.records.map((record, i) => ({
      kind: 'row',
      record,
      hints: { seq: i + 1, updatedAt: '', deletedAt: null },
    })),
  });
  await store.transact(spaceId, (d) => d.counters.set(deviceId, g.counters));
  const read = () => store.read(spaceId);
  return { s, g, a, read, replay };
}
const day = 86_400_000;
it('reopens the mirror, serializes competing updates and observes the exact day boundary', async () => {
  const { s, g, read, replay, a } = await setup();
  const sign = vi.spyOn(s.signer, 'sign');
  const first = await checkpoint(s, replay, 'open');
  if (!first) throw Error();
  const before = await read();
  const store = new MemoryLocalStore();
  await store.transact(spaceId, (d) => Object.assign(d, before));
  const restarted = { ...s, store, now: day };
  const { replay: restored } = await applyEntries({ ...restarted, entries: [] });
  const initial = await store.read(spaceId);
  expect(await checkpoint(restarted, restored, 'keyring')).toBeUndefined();
  restarted.now++;
  expect(await checkpoint(restarted, restored, 'receipt')).toBeUndefined();
  expect(await store.read(spaceId)).toEqual(initial);
  const changes = await Promise.all([
    checkpoint(restarted, restored, 'timer'),
    checkpoint(restarted, restored, 'open'),
  ]);
  expect(changes.filter(Boolean)).toHaveLength(1);
  expect(sign).toHaveBeenCalledTimes(2);
  const queued = (await store.read(spaceId)).queue;
  expect(queued).toHaveLength(2);
  const record = queued[1]?.record;
  if (!record) throw Error();
  expect(record).toMatchObject({
    recordId: first.record.recordId,
    version: 2,
    devSeq: g.counters.devSeq + 2,
  });
  const counts = { [s.deviceId]: first.record.devSeq };
  expect(C.verifyRecord(record, { ...a.ctx, keys: [g.ek], canWrite: () => true })).toMatchObject({
    status: 'verified',
    inner: {
      payload: { kind: 'checkpoint', floors: counts },
      seen: counts,
      keyringHead: before.appliedHeads.get(record.epoch),
    },
  });
  expect(
    (await checkpoint({ ...restarted, now: day * 2 + 2 }, restored, 'timer'))?.record.version,
  ).toBe(3);
});
it('refuses invalid triggers, time, stale replay and blocked writers without signing', async () => {
  const { s, read, replay } = await setup();
  const before = await read();
  const sign = vi.spyOn(s.signer, 'sign');
  // @ts-expect-error Untrusted trigger
  await expect(checkpoint(s, replay, 'unknown')).rejects.toThrow();
  await expect(checkpoint({ ...s, now: -1 }, replay, 'open')).rejects.toThrow();
  await expect(checkpoint(s, { ...replay, status: 'held' }, 'open')).rejects.toMatchObject({
    code: 'unapplied',
  });
  await expect(checkpoint({ ...s, isRevoked: () => true }, replay, 'open')).rejects.toMatchObject({
    code: 'device_revoked',
  });
  expect(sign).not.toHaveBeenCalled();
  expect(await read()).toEqual(before);
});
it('requires a matching applied tip for this space', async () => {
  const { s, read, replay } = await setup();
  const before = await read();
  const refused = { code: 'unapplied' };
  await expect(checkpoint(s, { ...replay, history: new Map() }, 'open')).rejects.toMatchObject(
    refused,
  );
  await expect(checkpoint({ ...s, spaceId: id(9) }, replay, 'open')).rejects.toMatchObject(refused);
  expect(await read()).toEqual(before);
  const tip = [...before.appliedHeads.entries()][0];
  if (!tip) throw Error();
  const [epoch, head] = tip;
  for (const [key, value] of [
    [epoch + 1, head],
    [epoch, { ...head, hash: 'wrong' }],
  ] as const) {
    const snapshot = await read();
    snapshot.appliedHeads.set(key, value);
    vi.spyOn(s.store, 'read').mockResolvedValueOnce(snapshot);
    await expect(checkpoint(s, replay, 'open')).rejects.toMatchObject(refused);
    expect(await read()).toEqual(before);
  }
});
