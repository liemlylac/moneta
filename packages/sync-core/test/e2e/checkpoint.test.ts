import * as C from '@moneta/crypto';
import { encodePushRecord } from '@moneta/protocol';
import { expect, it } from 'vitest';
import { MemoryLocalStore } from '../../src/local/memory-store.js';
import { applyEntries } from '../../src/sync/apply-records.js';
import { decodePage } from '../../src/sync/wire-pages.js';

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

import { enqueueSigned } from '../../src/sync/queue.js';
import { checkpoint } from '../../src/sync/checkpoint.js';
it('filters members independently of revocation and follows a close on rotation', async () => {
  const [alice, carol] = await Promise.all([person('alice', 1), person('carol', 2)]);
  const bob = await person('bob', 3);
  const spaceId = id(0);
  const counters = { devSeq: 0, prevHash: C.GENESIS_PREV_HASH };
  const g = await C.buildGenesis(alice.w, { spaceId, counters, seen: {} }, alice.recipient);
  const view = {
    ...{ spaceId, seen: {}, recipients: [alice.recipient, carol.recipient, bob.recipient] },
    ...{ counters: g.counters, state: g.state, ek: g.ek },
    parent: C.chainLinkOf(g.records.at(-1) as C.RecordEnvelope),
  };
  const adds = [
    { ...bob.user, role: 'admin' as const, history: 'all' as const },
    { ...carol.user, role: 'member' as const, history: 'from-join' as const },
  ];
  const invite = await C.buildTransition(alice.w, view, { adds });
  const parent = C.chainLinkOf(invite.records.at(-1) as C.RecordEnvelope);
  const header = { spaceId, recordId: id(5), epoch: 1, schemaVersion: 1, version: 1 };
  const own = { authorDeviceId: carol.w.deviceId, devSeq: 1, prevHash: C.GENESIS_PREV_HASH };
  const payload = { kind: 'transaction' as const, amount: 5, currency: 'VND', occurredAt: 1 };
  const inner = { payload, deleted: false, seen: {}, keyringHead: C.keyringHeadOf(parent) };
  const spend = await C.encryptRecord({ ...header, ...own }, inner, invite.ek, carol.w.store);

  let seq = 0;
  const wire = (records: C.RecordEnvelope[]) => {
    const hints = { updatedAt: '2026-12-01T00:00:00.000Z', deletedAt: null };
    const entries = records.map((record) => {
      const { deleted: _deleted, ...sent } = encodePushRecord(record, false);
      return { ...sent, seq: ++seq, ...hints };
    });
    return { records: entries, nextSeq: seq, hasMore: false };
  };
  const store = new MemoryLocalStore();
  const directory = new Map([alice, carol, bob].map((p) => [p.w.deviceId, p.ctx]));
  const lookup = {
    held: () => Promise.resolve(undefined),
    fetch: (device: string) => Promise.resolve(directory.get(device)),
  };
  const pull = (raw: ReturnType<typeof wire>) => {
    const page = decodePage(raw, spaceId);
    return applyEntries({
      ...{ store, lookup, spaceId, spaceKind: 'ledger', self: alice.user, now: 1 },
      ...{ ownDevices: new Set([alice.w.deviceId]), uekSecret: alice.uek.secretKey },
      ...{ entries: page.entries, cursor: page.nextSeq, fullResync: true },
    });
  };
  const first = await pull(wire([...g.records, ...invite.records, spend]));
  const { deviceId, store: signer } = alice.w;
  let revoked = false;
  const s = {
    store,
    spaceId,
    lookup,
    spaceKind: 'ledger' as const,
    self: alice.user,
    now: 2,
    ownDevices: new Set([deviceId]),
    uekSecret: alice.uek.secretKey,
    fullResync: true,
    deviceId,
    signer,
    isRevoked: (id: string) => revoked && id === carol.w.deviceId,
  };
  await store.transact(spaceId, (d) => d.counters.set(deviceId, invite.counters));
  const link = C.chainLinkOf(spend);
  const top = await C.encryptRecord(
    {
      ...header,
      ...own,
      recordId: id(6),
      devSeq: 2,
      prevHash: C.recordHash(link, link.nonce, link.ciphertextHash),
    },
    inner,
    invite.ek,
    carol.w.store,
  );
  const gap = await C.encryptRecord(
    { ...header, ...own, recordId: id(7), authorDeviceId: bob.w.deviceId, devSeq: 3 },
    inner,
    invite.ek,
    bob.w.store,
  );
  await applyEntries({
    ...s,
    entries: [top, gap].map((record) => ({
      kind: 'stub',
      stub: C.stubOf(record),
      hints: { seq: ++seq, supersededAt: '2026-12-01T00:00:00.000Z' },
    })),
  });
  const initial = await checkpoint(s, first.replay, 'open');
  if (!initial) throw Error();
  const aliceSeq = invite.counters.devSeq;
  const carolId = carol.w.deviceId;
  const bobId = bob.w.deviceId;
  expect(initial.inner.seen).toEqual({ [deviceId]: aliceSeq, [carolId]: 2, [bobId]: 3 });
  expect(initial.inner.payload).toEqual({
    kind: 'checkpoint',
    floors: { [deviceId]: aliceSeq, [carolId]: 1 },
  });
  revoked = true;
  s.now += 86_400_000;
  const next = await checkpoint(s, first.replay, 'timer');
  if (!next) throw Error();
  expect(next.inner.seen).toEqual({ [deviceId]: aliceSeq + 1, [bobId]: 3 });
  expect(next.inner.payload).toEqual({ kind: 'checkpoint', floors: { [deviceId]: aliceSeq + 1 } });
  revoked = false;
  const current = (await store.read(spaceId)).counters.get(deviceId) as C.Counters;
  const remove = await C.buildTransition(
    alice.w,
    { ...view, parent, counters: current, state: invite.state, ek: invite.ek },
    { removes: [carol.user] },
  );
  const { replay } = await pull(wire([initial.record, next.record, ...remove.records]));
  await store.transact(spaceId, (d) => d.counters.set(deviceId, remove.counters));
  const before = await store.read(spaceId);
  await expect(checkpoint(s, replay, 'keyring')).rejects.toMatchObject({
    code: 'closing_required',
  });
  expect(await store.read(spaceId)).toEqual(before);
  const [close] = await enqueueSigned(s, { close: true });
  expect(close?.inner.seen[carolId]).toBe(2);
  const after = await checkpoint(s, replay, 'keyring');
  expect(after?.record).toMatchObject({ recordId: initial.record.recordId, version: 3, epoch: 2 });
  const data = await store.read(spaceId);
  const record = data.queue.at(-1)?.record;
  if (!record) throw Error();
  const count = remove.counters.devSeq + 1;
  const opened = C.verifyRecord(record, { ...alice.ctx, keys: [remove.ek], canWrite: () => true });
  if (opened.status !== 'verified') throw Error();
  expect(opened.inner.seen).toEqual({ [deviceId]: count, [bobId]: 3 });
  expect(opened.inner.payload).toEqual({ kind: 'checkpoint', floors: { [deviceId]: count } });
  expect(opened.inner.keyringHead).toEqual(data.appliedHeads.get(2));
  expect(await checkpoint(s, replay, 'keyring')).toBeUndefined();
  expect(await store.read(spaceId)).toEqual(data);
});
