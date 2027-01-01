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
async function sharedSpace() {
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
  return {
    spend,
    nextSeq: () => ++seq,
    alice,
    bob,
    carol,
    s,
    store,
    first,
    invite,
    header,
    own,
    inner,
    parent,
    view,
    wire,
    pull,
    setRevoked(value: boolean) {
      revoked = value;
    },
  };
}

it('filters members independently of revocation and follows a close on rotation', async () => {
  const fixture = await sharedSpace();
  const {
    alice,
    bob,
    carol,
    s,
    store,
    first,
    invite,
    header,
    own,
    inner,
    parent,
    view,
    wire,
    pull,
  } = fixture;
  const { spaceId, deviceId } = s;
  const { spend } = fixture;
  const { nextSeq } = fixture;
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
      hints: { seq: nextSeq(), supersededAt: '2026-12-01T00:00:00.000Z' },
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
  fixture.setRevoked(true);
  s.now += 86_400_000;
  const next = await checkpoint(s, first.replay, 'timer');
  if (!next) throw Error();
  expect(next.inner.seen).toEqual({ [deviceId]: aliceSeq + 1, [bobId]: 3 });
  expect(next.inner.payload).toEqual({ kind: 'checkpoint', floors: { [deviceId]: aliceSeq + 1 } });
  fixture.setRevoked(false);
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

it.each(['stale', 'malformed with current hash'])(
  'rejects a %s scheduled head without signing or storing',
  async (variant) => {
    const { s } = await sharedSpace();
    const before = await s.store.read(s.spaceId);
    const applied = before.appliedHeads.get(Math.max(...before.appliedHeads.keys()));
    if (!applied) throw Error();
    const schedule =
      variant === 'stale'
        ? { ...applied, hash: `${applied.hash[0] === 'A' ? 'B' : 'A'}${applied.hash.slice(1)}` }
        : { recordId: 'bad', version: 0, hash: applied.hash };
    const sign = s.signer.sign.bind(s.signer);
    let signed = false;
    s.signer.sign = async (...args) => {
      signed = true;
      return sign(...args);
    };
    await expect(enqueueSigned(s, { schedule })).rejects.toMatchObject(
      variant === 'stale' ? {} : { name: 'ZodError' },
    );
    expect(signed).toBe(false);
    expect(await s.store.read(s.spaceId)).toEqual(before);
  },
);

it('creates an ordinary checkpoint after a closing checkpoint without an ordinary parent', async () => {
  const { alice, carol, s, view, parent, invite, pull, wire, store } = await sharedSpace();
  const { deviceId } = s;
  const current = (await store.read(s.spaceId)).counters.get(deviceId) as C.Counters;
  const removal = await C.buildTransition(
    alice.w,
    { ...view, parent, counters: current, state: invite.state, ek: invite.ek },
    { removes: [carol.user] },
  );
  const { replay } = await pull(wire(removal.records));
  await store.transact(s.spaceId, (d) => d.counters.set(deviceId, removal.counters));
  await expect(checkpoint(s, replay, 'keyring')).rejects.toMatchObject({
    code: 'closing_required',
  });
  const [closing] = await enqueueSigned(s, { close: true });
  if (!closing) throw Error();
  expect(closing.inner.payload).toMatchObject({ kind: 'checkpoint' });
  const ordinary = await checkpoint(s, replay, 'keyring');
  if (!ordinary) throw Error();
  expect(ordinary.record.recordId).not.toBe(closing.record.recordId);
  expect(ordinary.record.version).toBe(1);
  expect((await store.read(s.spaceId)).queue.map(({ record }) => record.recordId)).toEqual([
    closing.record.recordId,
    ordinary.record.recordId,
  ]);
});

for (const restart of [false, true]) {
  it.each(['checkpoint', 'transaction', 'deletion'])(
    `replaces a checkpoint taken over by %s once (restart=${String(restart)})`,
    async (kind) => {
      const { bob, s, first, header, own, inner, invite, pull, wire } = await sharedSpace();
      const original = await checkpoint(s, first.replay, 'open');
      if (!original) throw Error();
      const { recordId } = original.record;
      const payload =
        kind === 'checkpoint'
          ? { kind: 'checkpoint' as const, floors: {} }
          : kind === 'transaction'
            ? inner.payload
            : null;
      const takeover = await C.encryptRecord(
        { ...header, ...own, recordId, authorDeviceId: bob.w.deviceId, version: 2 },
        { ...inner, payload, deleted: !payload },
        invite.ek,
        bob.w.store,
      );
      const applied = await pull(wire(restart ? [original.record, takeover] : [takeover]));
      const snapshot = await s.store.read(s.spaceId);
      expect(snapshot.winners.get(recordId)?.record).toEqual(takeover);
      let replay = applied.replay;
      if (restart) {
        s.store = new MemoryLocalStore();
        await s.store.transact(s.spaceId, (d) => Object.assign(d, snapshot));
        replay = (
          await applyEntries({
            ...s,
            entries: [...snapshot.winners.values()]
              .filter((winner) => winner.seq !== null)
              .map((winner) => ({
                kind: 'row' as const,
                record: winner.record,
                hints: { seq: winner.seq as number, updatedAt: '', deletedAt: null },
              })),
          })
        ).replay;
      }
      expect(await checkpoint(s, replay, 'receipt')).toBeUndefined();
      const replacement = await checkpoint(s, replay, 'open');
      if (!replacement) throw Error();
      expect(replacement.record.recordId).not.toBe(recordId);
      expect(replacement.record.version).toBe(1);
      expect(await checkpoint(s, replay, 'timer')).toBeUndefined();
      s.now += 86_400_000;
      expect((await checkpoint(s, replay, 'timer'))?.record).toMatchObject({
        recordId: replacement.record.recordId,
        version: 2,
      });
      const after = await s.store.read(s.spaceId);
      expect(after.queue).toHaveLength(3);
      expect(after.winners.get(recordId)?.record).toEqual(takeover);
    },
  );
}
