import * as C from '@moneta/crypto';
import { expect, it, vi } from 'vitest';
import { MemoryLocalStore } from '../src/local/memory-store.js';
import * as permission from '../src/sync/write-permission.js';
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
import { enqueueSigned } from '../src/sync/queue.js';
const spaceId = id(0);
const payload = { kind: 'category', name: 'Food' } as const;
const head = (r: C.RecordEnvelope) => C.keyringHeadOf(C.chainLinkOf(r));
async function setup(provision = true) {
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
  await applyEntries({
    ...s,
    entries: g.records.map((record, i) => ({
      kind: 'row',
      record,
      hints: { seq: i + 1, updatedAt: '', deletedAt: null },
    })),
  });
  if (provision) await store.transact(spaceId, (d) => d.counters.set(deviceId, g.counters));
  const read = () => store.read(spaceId);
  const write = (parent?: C.KeyringHead) => enqueueSigned(s, { payload, parent });
  return { s, g, a, read, write };
}
it('serializes, retains sealed versions and exposes only committed changes', async () => {
  const { s, g, read, write } = await setup();
  const [[first], [second]] = await Promise.all([write(), write()]);
  if (!first || !second) throw Error();
  expect(first.record.devSeq).toBe(g.counters.devSeq + 1);
  expect(second.record.devSeq).toBe(first.record.devSeq + 1);
  expect(second.record.prevHash).toEqual(
    C.recordHash(
      C.chainLinkOf(first.record),
      first.record.nonce,
      C.chainLinkOf(first.record).ciphertextHash,
    ),
  );
  expect(second.inner.seen).toEqual({ [s.deviceId]: first.record.devSeq });
  const parent = head(first.record);
  const [edit] = await write(parent);
  if (!edit) throw Error();
  const before = await read();
  await expect(write(parent)).rejects.toMatchObject({ code: 'stale_parent' });
  expect(await read()).toEqual(before);
  await enqueueSigned(s, { parent: head(edit.record), payload: null });
  const data = await read();
  expect(data.queue.map((q) => [q.record.version, q.deleted])).toEqual([
    [1, false],
    [1, false],
    [2, false],
    [3, true],
  ]);
  expect(data.queue[0]?.record).toEqual(first.record);
  expect(data.winners.get(parent.recordId)).toMatchObject({
    dirty: true,
    seq: null,
    record: { version: 3 },
  });
});
it('refuses missing counters before signing', async () => {
  const { s, read, write } = await setup(false);
  const sign = vi.spyOn(s.signer, 'sign');
  await expect(write()).rejects.toMatchObject({ code: 'new_device_required' });
  expect(sign).not.toHaveBeenCalled();
  expect((await read()).queue).toEqual([]);
});
it('rejects bad signatures, stale revisions and revoked writers', async () => {
  const { s, read, write } = await setup();
  const before = await read();
  const real = s.signer.sign.bind(s.signer);
  const sign = vi.spyOn(s.signer, 'sign').mockResolvedValueOnce(new Uint8Array(64));
  await expect(write()).rejects.toMatchObject({ code: 'invalid_local' });
  expect(await read()).toEqual(before);
  sign.mockImplementationOnce(async (bytes) => {
    await s.store.transact(spaceId, () => {});
    return real(bytes);
  });
  await expect(write()).rejects.toMatchObject({ code: 'revision_conflict' });
  s.isRevoked = () => true;
  await expect(write()).rejects.toMatchObject({ code: 'device_revoked' });
  expect(await read()).toEqual({ ...before, revision: before.revision + 1 });
});
it('rolls back a batch and retries from its original counter', async () => {
  const { s, g, a, read } = await setup();
  const b = await person('bob', 2);
  const view = {
    spaceId,
    state: g.state,
    ek: g.ek,
    counters: g.counters,
    seen: {},
    parent: C.chainLinkOf(g.records.at(-1) as C.RecordEnvelope),
    recipients: [a.recipient, b.recipient],
  };
  const batch = await C.buildTransition(a.w, view, {
    adds: [{ ...b.user, role: 'member', history: 'all' }],
  });
  const before = await read();
  await expect(
    enqueueSigned(s, { batch: { ...batch, counters: g.counters } }),
  ).rejects.toMatchObject({ code: 'invalid_counter' });
  await expect(
    enqueueSigned(s, { batch: { records: [], counters: g.counters } }),
  ).rejects.toMatchObject({ code: 'empty_batch' });
  await expect(enqueueSigned(s, { batch, removingUsers: [b.user] })).rejects.toMatchObject({
    code: 'invalid_removal',
  });
  const wrongSeen = await C.buildTransition(a.w, { ...view, seen: { [b.w.deviceId]: 1 } }, {});
  await expect(enqueueSigned(s, { batch: wrongSeen })).rejects.toMatchObject({
    code: 'invalid_local',
  });
  const foreign = batch.records
    .slice(0, 1)
    .map((record) => ({ ...record, authorDeviceId: b.w.deviceId }));
  await expect(enqueueSigned(s, { batch: { ...batch, records: foreign } })).rejects.toMatchObject({
    code: 'invalid_chain',
  });
  const real = s.store.transact.bind(s.store);
  vi.spyOn(s.store, 'transact').mockImplementationOnce((id, fn, rev) =>
    real(
      id,
      (d) => {
        fn(d);
        throw Error('crash');
      },
      rev,
    ),
  );
  await expect(enqueueSigned(s, { batch })).rejects.toThrow('crash');
  expect(await read()).toEqual(before);
  await enqueueSigned(s, { batch });
  const data = await read();
  expect(data.queue.map((q) => q.record)).toEqual(batch.records);
  expect(new Set(data.queue.map((q) => q.batchId))).toEqual(
    new Set([batch.records.at(-1)?.recordId]),
  );
  expect(data.counters.get(s.deviceId)).toEqual(batch.counters);
  expect(data.appliedHeads).toEqual(before.appliedHeads);
  await expect(enqueueSigned(s, { batch })).rejects.toMatchObject({ code: 'invalid_chain' });
  expect(await read()).toEqual(data);
});
it('rechecks permission at commit and rejects invalid intent without advancing', async () => {
  const { s, read, write } = await setup();
  const before = await read();
  await expect(enqueueSigned(s, { payload: null })).rejects.toMatchObject({
    code: 'invalid_intent',
  });
  await expect(
    enqueueSigned(s, { payload: { ...payload, name: 3 as unknown as string } }),
  ).rejects.toMatchObject({ name: 'ZodError' });
  const real = s.signer.sign.bind(s.signer);
  vi.spyOn(s.signer, 'sign').mockImplementationOnce((bytes) => {
    s.isRevoked = () => true;
    return real(bytes);
  });
  await expect(write()).rejects.toMatchObject({ code: 'permission_changed' });
  expect(await read()).toEqual(before);
});
it('preserves served evidence and rejects a near-match parent', async () => {
  const { s, read, write } = await setup();
  const [first] = await write();
  if (!first) throw Error();
  const record = first.record;
  await applyEntries({
    ...s,
    entries: [{ kind: 'row', record, hints: { seq: 10, updatedAt: '', deletedAt: null } }],
  });
  const parent = head(record);
  const before = await read();
  await expect(
    write({ ...parent, hash: first.inner.keyringHead?.hash ?? '' }),
  ).rejects.toMatchObject({ code: 'stale_parent' });
  expect(await read()).toEqual(before);
  await write(parent);
  expect((await read()).evidence).toContainEqual(expect.objectContaining({ seq: 10, record }));
});
it('seals a linked chat under the applied EK without keeping plaintext intent', async () => {
  const { s, read } = await setup();
  const link = { kind: 'linked_chat', chatSpaceId: id(8) } as const;
  const [change] = await enqueueSigned(s, { payload: link });
  expect(change).toMatchObject({ keyClass: 'ek', inner: { payload: link } });
  expect(JSON.stringify((await read()).queue)).not.toContain(link.chatSpaceId);
});

it('ignores unknown authors, bad signatures in held evidence', async () => {
  const { s, g, a } = await setup();
  const other = await person('bob', 2);
  const rejected = await C.buildTransition(
    a.w,
    {
      spaceId,
      state: g.state,
      ek: g.ek,
      counters: g.counters,
      seen: {},
      parent: C.chainLinkOf(g.records.at(-1) as C.RecordEnvelope),
      recipients: [a.recipient],
    },
    {},
  );
  const record = rejected.records.at(-1) as C.RecordEnvelope;
  await s.store.transact(spaceId, (d) => {
    const item = { kind: 'record' as const, record, seq: 20, receivedAt: 1 };
    d.evidence.push(
      { ...item, seq: 21, record: { ...record, authorDeviceId: other.w.deviceId } },
      { ...item, seq: 22, record: { ...record, signature: new Uint8Array(64) } },
    );
  });
  const lookup = async (device: string) => (device === s.deviceId ? s.lookup.held() : undefined);
  const [change] = await enqueueSigned(
    { ...s, lookup: { held: lookup, fetch: lookup } },
    { payload: { kind: 'checkpoint', floors: {} } },
  );
  expect(change?.inner).toMatchObject({
    seen: { [s.deviceId]: g.counters.devSeq },
    payload: { kind: 'checkpoint', floors: { [s.deviceId]: g.counters.devSeq } },
  });
});

it('refuses a valid but rolled-back chain prefix', async () => {
  const { s, g, read, write } = await setup(false);
  const link = C.chainLinkOf(g.records[0] as C.RecordEnvelope);
  await s.store.transact(spaceId, (d) =>
    d.counters.set(s.deviceId, {
      devSeq: link.devSeq,
      prevHash: C.recordHash(link, link.nonce, link.ciphertextHash),
    }),
  );
  const before = await read();
  await expect(write()).rejects.toMatchObject({ code: 'new_device_required' });
  expect(await read()).toEqual(before);
});

it('checks parent state, version and kind independently and reserves keyring writes', async () => {
  const { s, a, g, read, write } = await setup();
  const [change] = await write();
  if (!change) throw Error();
  const parent = head(change.record);
  const before = await read();
  await expect(write({ ...parent, version: 2 })).rejects.toMatchObject({ code: 'stale_parent' });
  await expect(
    enqueueSigned(s, { parent, payload: { kind: 'checkpoint', floors: {} } }),
  ).rejects.toMatchObject({ code: 'stale_parent' });
  await expect(
    enqueueSigned(s, { payload: { ...a.user, kind: 'membership', action: 'add', role: 'admin' } }),
  ).rejects.toMatchObject({ code: 'invalid_intent' });
  await expect(
    enqueueSigned(s, { parent: head(g.records.at(-1) as C.RecordEnvelope), payload: null }),
  ).rejects.toMatchObject({ code: 'stale_parent' });
  expect(await read()).toEqual(before);
  await s.store.transact(spaceId, (d) => {
    const row = d.winners.get(parent.recordId);
    if (row) row.state = 'hidden';
  });
  const hidden = await read();
  await expect(write(parent)).rejects.toMatchObject({ code: 'stale_parent' });
  expect(await read()).toEqual(hidden);
});

it('rejects held replay even with the applied tip and keys', async () => {
  const { read, write } = await setup();
  const before = await read();
  const replay = permission.replayWithFormatHold;
  const spy = vi
    .spyOn(permission, 'replayWithFormatHold')
    .mockImplementationOnce((input) => ({ ...replay(input), status: 'held' }));
  try {
    await expect(write()).rejects.toMatchObject({ code: 'unapplied' });
  } finally {
    spy.mockRestore();
  }
  expect(await read()).toEqual(before);
});

it('includes the local counter before pulling its predecessor', async () => {
  const { s, g, write } = await setup();
  const devSeq = g.counters.devSeq + 1;
  await s.store.transact(spaceId, (d) =>
    d.counters.set(s.deviceId, { devSeq, prevHash: new Uint8Array(32).fill(1) }),
  );
  const [change] = await write();
  expect(change?.inner.seen).toEqual({ [s.deviceId]: devSeq });
});

it('edits a pre-join category with the history key', async () => {
  const { s, g, a, write, read } = await setup();
  const [first] = await write();
  if (!first) throw Error();
  const b = await person('bob', 2);
  const batch = await C.buildTransition(
    a.w,
    {
      spaceId,
      state: g.state,
      ek: g.ek,
      counters: (await read()).counters.get(s.deviceId) as C.Counters,
      seen: {},
      parent: C.chainLinkOf(g.records.at(-1) as C.RecordEnvelope),
      recipients: [a.recipient, b.recipient],
    },
    { adds: [{ ...b.user, role: 'member', history: 'from-join' }] },
  );
  await applyEntries({
    ...s,
    entries: [first.record, ...batch.records].map((record, i) => ({
      kind: 'row',
      record,
      hints: { seq: 10 + i, updatedAt: '', deletedAt: null },
    })),
  });
  await s.store.transact(spaceId, (d) => d.counters.set(s.deviceId, batch.counters));
  const [edit] = await write(head(first.record));
  expect(edit?.keyClass).toBe('hk');
});

it('requires the ordinary checkpoint parent even after an update', async () => {
  const { s, read } = await setup();
  const request = { payload: { kind: 'checkpoint' as const, floors: {} } };
  const [first] = await enqueueSigned(s, request);
  if (!first) throw Error();
  const [updated] = await enqueueSigned(s, { ...request, parent: head(first.record) });
  expect(updated?.record).toMatchObject({ recordId: first.record.recordId, version: 2 });
  const before = await read();
  await expect(enqueueSigned(s, request)).rejects.toMatchObject({ code: 'stale_parent' });
  expect(await read()).toEqual(before);
});
