import * as C from '@moneta/crypto';
import { encodePushRecord } from '@moneta/protocol';
import { expect, it } from 'vitest';
import { MemoryLocalStore } from '../../src/local/memory-store.js';
import { signedKey } from '../../src/local/local-store.js';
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
it.each([true, false])(
  'other admin removes = %s, rechecks removal and closes with revoked evidence before ordinary writes',
  async (other) => {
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
    await pull(wire([...g.records, ...invite.records, spend]));
    const { deviceId, store: signer } = alice.w;
    let revoked = true;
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
    const [ordinary] = await enqueueSigned(s, { payload });
    expect(ordinary?.inner.seen).toEqual({ [deviceId]: invite.counters.devSeq });
    const current = (await store.read(spaceId)).counters.get(deviceId) as C.Counters;
    const remove = await C.buildTransition(
      other ? bob.w : alice.w,
      { ...view, parent, counters: other ? counters : current, state: invite.state, ek: invite.ek },
      { removes: [carol.user] },
    );
    const sign = signer.sign.bind(signer);
    signer.sign = async (bytes) => {
      await pull(wire([ordinary?.record as C.RecordEnvelope, ...remove.records]));
      return sign(bytes);
    };
    await expect(enqueueSigned(s, { payload })).rejects.toMatchObject({
      code: 'revision_conflict',
    });
    signer.sign = sign;
    const local = other ? current : remove.counters;
    await store.transact(spaceId, (d) => d.counters.set(deviceId, local));
    const fork = await C.encryptRecord(
      { ...header, ...own, recordId: id(6), authorDeviceId: bob.w.deviceId, devSeq: 50 },
      inner,
      invite.ek,
      bob.w.store,
    );
    await store.transact(spaceId, (d) => {
      d.evidence.push({ kind: 'record', record: fork, seq: 100, receivedAt: 1 });
      d.rejected.set(signedKey(fork), {
        seq: 100,
        recordId: fork.recordId,
        authorDeviceId: bob.w.deviceId,
        receivedAt: 1,
        reason: 'equivocation',
      });
    });
    const before = await store.read(spaceId);
    await expect(enqueueSigned(s, { payload })).rejects.toMatchObject({ code: 'closing_required' });
    expect(await store.read(spaceId)).toEqual(before);
    const active = other ? { [bob.w.deviceId]: remove.counters.devSeq } : {};
    const [close] = await enqueueSigned(s, { close: true });
    expect(close?.inner.seen).toEqual({
      ...active,
      [deviceId]: local.devSeq,
      [carol.w.deviceId]: 1,
    });
    expect(close?.inner.payload).toEqual({
      kind: 'checkpoint',
      floors: { ...active, [deviceId]: local.devSeq },
    });
    if (!close) throw Error();
    await expect(
      enqueueSigned(s, { parent: C.keyringHeadOf(C.chainLinkOf(close.record)), payload: null }),
    ).rejects.toMatchObject({ code: 'stale_parent' });
    await expect(enqueueSigned(s, { close: true })).rejects.toMatchObject({
      code: 'no_closing_due',
    });
    // A refused closing write was redone, leaving only a signed stub for v1.
    const hash = (record: C.RecordEnvelope) => {
      const link = C.chainLinkOf(record);
      return C.recordHash(link, link.nonce, link.ciphertextHash);
    };
    const { record } = close;
    const redo = await C.encryptRecord(
      {
        ...header,
        recordId: record.recordId,
        epoch: record.epoch,
        version: 2,
        authorDeviceId: deviceId,
        devSeq: record.devSeq + 1,
        prevHash: hash(record),
      },
      { ...close.inner, seen: { ...close.inner.seen, [deviceId]: record.devSeq } },
      remove.ek,
      signer,
    );
    await store.transact(spaceId, (d) => {
      const winner = d.winners.get(record.recordId);
      const queued = d.queue.find((q) => q.record.recordId === record.recordId);
      if (!winner || !queued) throw Error();
      winner.record = queued.record = redo;
      d.evidence.push({ kind: 'stub', stub: C.stubOf(record), seq: ++seq, receivedAt: 2 });
      d.versions.set(record.recordId, { version: 2, authorDeviceId: deviceId });
      d.counters.set(deviceId, { devSeq: redo.devSeq, prevHash: hash(redo) });
    });
    revoked = false;
    const [next] = await enqueueSigned(s, { payload });
    expect(next?.inner.seen).toEqual({ ...active, [deviceId]: redo.devSeq });
    expect(next?.record.epoch).toBe(2);
    await expect(
      enqueueSigned(s, {
        parent: C.keyringHeadOf(C.chainLinkOf(redo)),
        payload: null,
      }),
    ).rejects.toMatchObject({ code: 'stale_parent' });
    const checkpoint = { payload: { kind: 'checkpoint' as const, floors: {} } };
    const [regular] = await enqueueSigned(s, checkpoint);
    expect(regular?.inner.seen).not.toHaveProperty(carol.w.deviceId);
    const late = await C.encryptRecord(
      { ...header, ...own, recordId: id(7), devSeq: 2, prevHash: hash(spend) },
      inner,
      invite.ek,
      carol.w.store,
    );
    await store.transact(spaceId, (d) => {
      d.evidence.push({ kind: 'record', record: late, seq: ++seq, receivedAt: 3 });
    });
    await expect(enqueueSigned(s, { payload })).rejects.toMatchObject({ code: 'closing_required' });
    const [extra] = await enqueueSigned(s, { close: true });
    expect(extra?.inner.seen[carol.w.deviceId]).toBe(2);
    await expect(enqueueSigned(s, { close: true })).rejects.toMatchObject({
      code: 'no_closing_due',
    });
    await expect(enqueueSigned(s, { payload })).resolves.toHaveLength(1);
    await expect(enqueueSigned(s, checkpoint)).rejects.toMatchObject({ code: 'stale_parent' });
  },
);
