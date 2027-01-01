import * as C from '@moneta/crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrateMirror, SqliteLocalStore } from '../../src/sync/sqlite-mirror.js';
import { openNodeSqlite } from '../support/node-sqlite.js';
import * as permission from '../../src/sync/write-permission.js';
import { expect, it, vi } from 'vitest';
import { MemoryLocalStore } from '../../src/local/memory-store.js';
import { applyEntries } from '../../src/sync/apply-records.js';
const id = (n: number) => `01890a5d-ac96-774b-bcce-b302499b000${String(n)}`;
async function person(name: string, n: number, keys = C.generateUserKeys()) {
  const user = { userId: `u_${name}`, serverName: 'a.example' };
  const { uek, umk } = keys;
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
  return { user, uek, umk, ctx, recipient, w: { store, deviceId, user } };
}
import { enqueueSigned } from '../../src/sync/queue.js';
const spaceId = id(0);
const payload = { kind: 'category', name: 'Food' } as const;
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
import { pushPending } from '../../src/sync/push.js';
import { signedKey, type QueuedCopy } from '../../src/local/local-store.js';
async function fixture() {
  const f = await setup();
  const { s, g, a, read } = f;
  const entries: C.Held[] = g.records.map((record, i) => ({ seq: i + 1, record, ctx: a.ctx }));
  const pull = vi.fn(async () => {
    const { replay, judged } = await applyEntries({ ...s, entries: [] });
    return {
      replay,
      judged,
      entries,
      revision: (await read()).revision,
      closingDue: false,
      transition: () => ({ recipients: [a.recipient], change: {} }),
    };
  });
  const push = vi.fn((_id: string, copies: readonly QueuedCopy[]) =>
    Promise.resolve({
      response: {
        results: copies.map(({ record: r }) => ({
          recordId: r.recordId,
          outcome: 'refused_stub',
          reason: 'conflict',
          seq: r.devSeq,
        })),
      },
    }),
  );
  const o = { ...s, clock: () => 10, baseMs: 10, capMs: 100, push, pull };
  async function rotation() {
    const counters = (await read()).counters.get(s.deviceId);
    if (!counters) throw Error();
    return C.buildTransition(
      a.w,
      {
        spaceId,
        counters,
        seen: {},
        state: g.state,
        ek: g.ek,
        parent: C.chainLinkOf(g.records.at(-1) as C.RecordEnvelope),
        recipients: [a.recipient],
      },
      {},
    );
  }
  return { ...f, o, rotation };
}
it('retrieves the applied state before redo and persists the per-epoch budget', async () => {
  const { o, g, a, write, read } = await fixture();
  await write();
  await write();
  const [one, two] = (await read()).queue;
  if (!one || !two) throw Error();
  const warnings = await pushPending(o);
  expect(o.pull).toHaveBeenCalledAfter(o.push);
  expect(warnings).toContainEqual({ code: 'W12', spaceId, recordId: one.record.recordId });
  const link = C.chainLinkOf(two.record);
  expect((await read()).queue[2]).toMatchObject({
    redoneAt: [0],
    record: {
      recordId: one.record.recordId,
      version: 2,
      devSeq: link.devSeq + 1,
      prevHash: C.recordHash(link, link.nonce, link.ciphertextHash),
    },
  });
  expect(
    C.verifyRecord((await read()).queue[2]?.record as C.RecordEnvelope, {
      ...a.ctx,
      keys: [g.hk, g.ek],
      canWrite: () => true,
    }),
  ).toMatchObject({ keyIndex: 1 });
  await pushPending({ ...o });
  await pushPending({ ...o });
  expect((await read()).queue).toHaveLength(4);
});
it('ignores a signed high version outside the verified version chain', async () => {
  const { o, s, g, a, write, read } = await fixture();
  await write();
  const original = (await read()).queue[0];
  if (!original) throw Error();
  const hostile = await C.encryptRecord(
    {
      spaceId,
      recordId: original.record.recordId,
      authorDeviceId: s.deviceId,
      epoch: 0,
      version: 99,
      schemaVersion: 1,
      devSeq: 1,
      prevHash: new Uint8Array(32),
    },
    {
      payload,
      deleted: false,
      seen: {},
      keyringHead: C.keyringHeadOf(C.chainLinkOf(g.records.at(-1) as C.RecordEnvelope)),
    },
    g.ek,
    s.signer,
  );
  o.pull.mockImplementation(async () => {
    const { replay, judged } = await applyEntries({ ...s, entries: [] });
    const entries: C.Held[] = [
      ...g.records.map((record, i) => ({ seq: i + 1, record, ctx: a.ctx })),
      { seq: g.records.length + 1, record: hostile, ctx: a.ctx },
    ];
    return {
      replay,
      judged,
      entries,
      revision: (await read()).revision,
      closingDue: false,
      transition: () => ({ recipients: [a.recipient], change: {} }),
    };
  });
  await pushPending(o);
  expect((await read()).queue.at(-1)?.record).toMatchObject({
    recordId: original.record.recordId,
    version: 2,
  });
});
it('does not repair from a pull snapshot made stale by a concurrent local change', async () => {
  const { o, s, a, write, read } = await fixture();
  await write();
  o.pull.mockImplementation(async () => {
    const { replay, judged } = await applyEntries({ ...s, entries: [] });
    const revision = (await read()).revision;
    await s.store.transact(spaceId, (d) => {
      d.syncedAt = 11;
    });
    return {
      replay,
      judged,
      entries: [],
      revision,
      closingDue: false,
      transition: () => ({ recipients: [a.recipient], change: {} }),
    };
  });
  await pushPending(o);
  expect((await read()).queue).toHaveLength(1);
});
it('keeps the verified winner and version guard when a refused copy is served', async () => {
  const { o, s, g, a, rotation, read } = await fixture();
  await enqueueSigned(s, { batch: await rotation() });
  const original = (await read()).queue.find((q) => q.batchId);
  if (!original) throw Error();
  o.pull.mockImplementation(async () => {
    const entries: C.Held[] = [
      ...g.records.map((record, i) => ({ seq: i + 1, record, ctx: a.ctx })),
      { seq: g.records.length + 1, record: original.record, ctx: a.ctx },
    ];
    const page = [
      ...g.records.map((record, i) => ({
        kind: 'row' as const,
        record,
        hints: { seq: i + 1, updatedAt: '', deletedAt: null },
      })),
      {
        kind: 'row' as const,
        record: original.record,
        hints: { seq: g.records.length + 1, updatedAt: '', deletedAt: null },
      },
    ];
    const { replay, judged } = await applyEntries({ ...s, entries: page });
    return {
      replay,
      judged,
      entries,
      revision: (await read()).revision,
      closingDue: false,
      transition: () => ({ recipients: [a.recipient], change: {} }),
    };
  });
  const warnings = await pushPending(o);
  expect(warnings).toContainEqual({
    code: 'W22',
    spaceId,
    deviceIds: [s.deviceId],
    recordIds: [original.record.recordId],
  });
  const winner = (await read()).winners.get(original.record.recordId);
  expect(winner?.record).toEqual(original.record);
  expect((await read()).versions.get(original.record.recordId)).toEqual({
    version: 1,
    authorDeviceId: s.deviceId,
  });
  await applyEntries({
    ...s,
    entries: [
      ...g.records.map((record, i) => ({
        kind: 'row' as const,
        record,
        hints: { seq: i + 1, updatedAt: '', deletedAt: null },
      })),
      {
        kind: 'row' as const,
        record: original.record,
        hints: { seq: g.records.length + 1, updatedAt: '', deletedAt: null },
      },
    ],
  });
  expect((await read()).winners.get(original.record.recordId)?.record).toEqual(original.record);
});
it('delivers the sealed link intact and signs the discard', async () => {
  const { o, write, read, a, g } = await fixture();
  await write();
  const original = (await read()).queue[0];
  if (!original) throw Error();
  await pushPending({ ...o, discard: new Set([signedKey(original.record)]) });
  expect(o.push.mock.calls[0]?.[1]).toEqual([original]);
  const q = (await read()).queue.at(-1);
  if (!q) throw Error();
  expect(q.record).toMatchObject({ recordId: original.record.recordId, version: 2, epoch: 0 });
  expect(C.verifyRecord(q.record, { ...a.ctx, keys: [g.ek], canWrite: () => true })).toMatchObject({
    inner: { payload: null, deleted: true },
  });
});
it('writes v3 after a newer applied epoch and resumes after reload', async () => {
  const { o, s, g, a, rotation, read, write } = await fixture();
  const batch = await rotation();
  await enqueueSigned(s, { batch });
  await pushPending(o);
  const [original, withdrawal, replacement] = (await read()).queue;
  if (!original || !withdrawal || !replacement) throw Error();
  expect(withdrawal).toMatchObject({
    deleted: true,
    batchId: null,
    record: { version: 2, recordId: original.record.recordId },
  });
  expect(replacement.batchId).not.toBe(original.batchId);
  expect(replacement.redoneAt).toEqual([0]);
  await pushPending({ ...o });
  await write();
  const warnings = await pushPending({ ...o });
  expect(warnings).toContainEqual({ code: 'W12', spaceId, recordId: original.record.recordId });
  const queue = (await read()).queue;
  expect(
    queue
      .filter((q) => q.record.recordId === original.record.recordId)
      .map((q) => [q.record.version, q.receipt?.outcome]),
  ).toEqual([
    [1, 'refused_stub'],
    [2, 'refused_stub'],
  ]);
  expect(
    queue.some((q) => q.record.devSeq > replacement.record.devSeq && !q.deleted && q.receipt),
  ).toBe(true);
  const advanced = await C.buildTransition(
    a.w,
    {
      spaceId,
      counters: g.counters,
      seen: {},
      state: g.state,
      ek: g.ek,
      parent: C.chainLinkOf(g.records.at(-1) as C.RecordEnvelope),
      recipients: [a.recipient],
    },
    {},
  );
  const entries: C.Held[] = [
    ...g.records.map((record, i) => ({ seq: i + 1, record, ctx: a.ctx })),
    ...advanced.records.map((record, i) => ({ seq: g.records.length + i + 1, record, ctx: a.ctx })),
  ];
  const pageEntries = entries.map((entry) => {
    if ('stub' in entry) throw Error();
    return {
      kind: 'row' as const,
      record: entry.record,
      hints: { seq: entry.seq, updatedAt: '', deletedAt: null },
    };
  });
  const persisted = await read();
  const reloaded = new MemoryLocalStore();
  await reloaded.transact(spaceId, (d) => Object.assign(d, persisted));
  const snapshotStore = new MemoryLocalStore();
  const advanceResult = await applyEntries({
    ...s,
    store: snapshotStore,
    entries: pageEntries,
  });
  expect(advanceResult.replay.status).toBe('published');
  expect([...advanceResult.replay.history.keys()]).toContain(advanced.state.epoch);
  const appliedTip = advanceResult.replay.history.get(advanced.state.epoch);
  if (!appliedTip) throw Error();
  await reloaded.transact(spaceId, (draft) => {
    draft.appliedHeads.set(advanced.state.epoch, C.keyringHeadOf(appliedTip.record));
  });
  const pull = async () => {
    const { replay, judged } = await applyEntries({
      ...s,
      store: snapshotStore,
      entries: pageEntries,
    });
    return {
      replay,
      judged,
      entries,
      revision: (await reloaded.read(spaceId)).revision,
      closingDue: false,
    };
  };
  await pushPending({ ...o, store: reloaded, pull });
  expect(
    (await reloaded.read(spaceId)).queue
      .filter((q) => q.record.recordId === original.record.recordId)
      .map((q) => q.record.version),
  ).toEqual([1, 2, 3]);
});
it('does not make a later withdrawal from a pulled stub without a refused receipt', async () => {
  const { o, s, rotation, read } = await fixture();
  await enqueueSigned(s, { batch: await rotation() });
  await pushPending(o);
  const withdrawal = (await read()).queue.find((copy) => copy.record.version === 2);
  if (!withdrawal) throw Error();
  await s.store.transact(spaceId, (draft) => {
    const queued = draft.queue.find(
      (copy) => copy.record.recordId === withdrawal.record.recordId && copy.record.version === 2,
    );
    if (!queued) throw Error();
    queued.receipt = null;
    queued.notBefore = 100;
  });
  const snapshot = await o.pull();
  const pulledStub: C.Held = {
    seq: 100,
    stub: C.chainLinkOf(withdrawal.record),
    author: s.self,
  };
  o.pull.mockImplementation(async () => ({
    ...snapshot,
    entries: [...snapshot.entries, pulledStub],
  }));
  const saved = await read();
  const restarted = new MemoryLocalStore();
  await restarted.transact(spaceId, (draft) => Object.assign(draft, saved));
  await pushPending({
    ...o,
    store: restarted,
    pull: async () => ({
      ...snapshot,
      entries: [...snapshot.entries, pulledStub],
      revision: (await restarted.read(spaceId)).revision,
    }),
  });
  const versions = (await restarted.read(spaceId)).queue
    .filter((copy) => copy.record.recordId === withdrawal.record.recordId)
    .map((copy) => [copy.record.version, copy.receipt?.outcome]);
  expect(versions).toEqual([
    [1, 'refused_stub'],
    [2, undefined],
  ]);
});
it('honors revocation for signing while still draining sealed links', async () => {
  const { o, write, read } = await fixture();
  await write();
  const sign = vi.spyOn(o.signer, 'sign');
  await pushPending({ ...o, isRevoked: () => true });
  expect(sign).not.toHaveBeenCalled();
  expect((await read()).queue[0]?.receipt?.outcome).toBe('refused_stub');
});

it('warns W18 when verified from-join history has no HK for a refused repair', async () => {
  const { o, s, g, a } = await fixture();
  const deviceId = id(3);
  const signer = new C.MemoryKeyStore();
  const dskPub = C.publicKeyFromJwk(await signer.generateSigningKey());
  const cert = { ...a.user, deviceId, dskPub, securityLevel: 'software' as const, createdAt: 1 };
  const second = {
    ...a.ctx,
    cert,
    certSig: C.signObject(C.deviceCertCodec, cert, a.umk.secretKey),
  };
  const record = await C.encryptRecord(
    {
      spaceId,
      recordId: id(4),
      authorDeviceId: deviceId,
      epoch: 0,
      version: 1,
      schemaVersion: 1,
      devSeq: 1,
      prevHash: C.GENESIS_PREV_HASH,
    },
    {
      payload,
      deleted: false,
      seen: {},
      keyringHead: C.keyringHeadOf(C.chainLinkOf(g.records.at(-1) as C.RecordEnvelope)),
    },
    g.ek,
    signer,
  );
  const queued: QueuedCopy = {
    record,
    deleted: false,
    batchId: null,
    queuedAt: 1,
    attempts: 0,
    notBefore: 0,
    redoneAt: [],
    receipt: { outcome: 'refused_stub', seq: 1, reason: 'conflict' },
  };
  const b = await person('bob', 2);
  const view = (t: C.BuiltTransition) => ({
    spaceId,
    counters: t.counters,
    seen: {},
    state: t.state,
    ek: t.ek,
    parent: C.chainLinkOf(t.records.at(-1) as C.RecordEnvelope),
    recipients: [a.recipient, b.recipient],
  });
  const joined = await C.buildTransition(a.w, view(g), {
    adds: [{ ...b.user, role: 'member', history: 'from-join' }],
  });
  const rotated = await C.buildTransition(a.w, view(joined), {});
  const keyringRecords = [...g.records, ...joined.records, ...rotated.records];
  const entries: C.Held[] = keyringRecords.map((entry, i) => ({
    seq: i + 1,
    record: entry,
    ctx: a.ctx,
  }));
  const lookup = {
    held: async (id: string) => (id === deviceId ? second : id === b.w.deviceId ? b.ctx : a.ctx),
    fetch: async (id: string) => (id === deviceId ? second : id === b.w.deviceId ? b.ctx : a.ctx),
  };
  const clean = new MemoryLocalStore();
  const applied = await applyEntries({
    ...s,
    store: clean,
    lookup,
    ownDevices: new Set([s.deviceId, deviceId]),
    entries: keyringRecords.map((entry, i) => ({
      kind: 'row' as const,
      record: entry,
      hints: { seq: i + 1, updatedAt: '', deletedAt: null },
    })),
  });
  expect(applied.replay.status).toBe('published');
  const history = new Map(applied.replay.history);
  const tip = [...history.entries()].at(-1);
  if (!tip) throw Error();
  history.set(tip[0], { ...tip[1], bundle: { ek: tip[1].bundle?.ek ?? rotated.ek } });
  await clean.transact(spaceId, (d) => {
    d.counters.set(deviceId, {
      devSeq: 1,
      prevHash: C.recordHash(
        C.chainLinkOf(record),
        record.nonce,
        C.chainLinkOf(record).ciphertextHash,
      ),
    });
    d.winners.set(record.recordId, {
      record,
      dirty: true,
      state: 'verified',
      seq: null,
      receivedAt: 1,
      updatedAt: null,
      deletedAt: null,
    });
    d.versions.set(record.recordId, { version: 1, authorDeviceId: deviceId });
    d.queue.push(queued);
  });
  const baseline = await clean.read(spaceId);
  const withHk = new MemoryLocalStore();
  await withHk.transact(spaceId, (d) => Object.assign(d, baseline));
  await pushPending({
    ...o,
    store: withHk,
    deviceId,
    signer,
    ownDevices: new Set([s.deviceId, deviceId]),
    lookup,
    pull: async () => ({
      ...applied,
      entries,
      revision: (await withHk.read(spaceId)).revision,
      closingDue: false,
    }),
  });
  const hkRedo = (await withHk.read(spaceId)).queue.at(-1)?.record;
  if (!hkRedo) throw Error();
  expect(
    C.verifyRecord(hkRedo, {
      ...second,
      keys: [tip[1].bundle?.hk as Uint8Array, tip[1].bundle?.ek as Uint8Array],
      canWrite: () => true,
    }),
  ).toMatchObject({ keyIndex: 0 });
  const warnings = await pushPending({
    ...o,
    store: clean,
    deviceId,
    signer,
    ownDevices: new Set([s.deviceId, deviceId]),
    lookup,
    pull: async () => ({
      ...applied,
      replay: { ...applied.replay, history },
      entries,
      revision: (await clean.read(spaceId)).revision,
      closingDue: false,
    }),
  });
  expect(warnings).toContainEqual({ code: 'W18', spaceId, recordId: record.recordId });
  expect((await clean.read(spaceId)).queue).toHaveLength(1);
});
it('resumes an ordinary redo once at a verified new epoch and preserves its budget after reload', async () => {
  const { o, s, g, a } = await fixture();
  const deviceId = id(3);
  const signer = new C.MemoryKeyStore();
  const dskPub = C.publicKeyFromJwk(await signer.generateSigningKey());
  const cert = {
    ...a.user,
    deviceId,
    dskPub,
    securityLevel: 'software' as const,
    createdAt: 1,
  };
  const second = {
    ...a.ctx,
    cert,
    certSig: C.signObject(C.deviceCertCodec, cert, a.umk.secretKey),
  };
  const record = await C.encryptRecord(
    {
      spaceId,
      recordId: id(4),
      authorDeviceId: deviceId,
      epoch: 0,
      version: 1,
      schemaVersion: 1,
      devSeq: 1,
      prevHash: C.GENESIS_PREV_HASH,
    },
    {
      payload,
      deleted: false,
      seen: {},
      keyringHead: C.keyringHeadOf(C.chainLinkOf(g.records.at(-1) as C.RecordEnvelope)),
    },
    g.ek,
    signer,
  );
  const queued: QueuedCopy = {
    record,
    deleted: false,
    batchId: null,
    queuedAt: 1,
    attempts: 0,
    notBefore: 0,
    redoneAt: [0],
    receipt: { outcome: 'refused_stub', seq: 1, reason: 'conflict' },
  };
  const b = await person('bob', 2);
  const joined = await C.buildTransition(
    a.w,
    {
      spaceId,
      counters: g.counters,
      seen: {},
      state: g.state,
      ek: g.ek,
      parent: C.chainLinkOf(g.records.at(-1) as C.RecordEnvelope),
      recipients: [a.recipient, b.recipient],
    },
    { adds: [{ ...b.user, role: 'admin', history: 'all' }] },
  );
  const rotated = await C.buildTransition(
    b.w,
    {
      spaceId,
      counters: { devSeq: 0, prevHash: C.GENESIS_PREV_HASH },
      seen: {},
      state: joined.state,
      ek: joined.ek,
      parent: C.chainLinkOf(joined.records.at(-1) as C.RecordEnvelope),
      recipients: [a.recipient, b.recipient],
    },
    {},
  );
  const keyringRecords = [...g.records, ...joined.records, ...rotated.records];
  const entries = keyringRecords.map((record, i) => ({
    seq: i + 1,
    record,
    ctx: i < g.records.length + joined.records.length ? a.ctx : b.ctx,
  }));
  const lookup = {
    held: async (id: string) => (id === b.w.deviceId ? b.ctx : id === deviceId ? second : a.ctx),
    fetch: async (id: string) => (id === b.w.deviceId ? b.ctx : id === deviceId ? second : a.ctx),
  };
  const clean = new MemoryLocalStore();
  const page = entries.map((entry) => ({
    kind: 'row' as const,
    record: entry.record,
    hints: { seq: entry.seq, updatedAt: '', deletedAt: null },
  }));
  const applied = await applyEntries({ ...s, store: clean, lookup, entries: page });
  expect(applied.replay.status).toBe('published');
  expect([...applied.replay.history.keys()]).toEqual([0, 1, 2]);
  const removedDevice = id(8);
  const checkpoint = await C.encryptRecord(
    {
      spaceId,
      recordId: id(9),
      authorDeviceId: deviceId,
      epoch: 0,
      version: 1,
      schemaVersion: 1,
      devSeq: 2,
      prevHash: C.recordHash(
        C.chainLinkOf(record),
        record.nonce,
        C.chainLinkOf(record).ciphertextHash,
      ),
    },
    {
      payload: { kind: 'checkpoint', floors: {} },
      deleted: false,
      seen: { [removedDevice]: 12 },
      keyringHead: C.keyringHeadOf(C.chainLinkOf(g.records.at(-1) as C.RecordEnvelope)),
    },
    g.ek,
    signer,
  );
  await clean.transact(spaceId, (d) => {
    d.counters.set(deviceId, {
      devSeq: 2,
      prevHash: C.recordHash(
        C.chainLinkOf(checkpoint),
        checkpoint.nonce,
        C.chainLinkOf(checkpoint).ciphertextHash,
      ),
    });
    d.winners.set(queued.record.recordId, {
      record,
      dirty: true,
      state: 'verified',
      seq: null,
      receivedAt: 1,
      updatedAt: null,
      deletedAt: null,
    });
    d.versions.set(queued.record.recordId, { version: 1, authorDeviceId: deviceId });
    d.queue.push({
      ...queued,
      redoneAt: [0],
      receipt: { outcome: 'refused_stub', seq: queued.record.devSeq, reason: 'conflict' },
    });
    d.queue.push({
      record: checkpoint,
      deleted: false,
      batchId: null,
      queuedAt: 1,
      attempts: 0,
      notBefore: 0,
      redoneAt: [],
      receipt: { outcome: 'refused_stub', seq: checkpoint.devSeq, reason: 'conflict' },
    });
  });
  const session = {
    ...s,
    store: clean,
    deviceId,
    signer,
    ownDevices: new Set([s.deviceId, deviceId]),
  };
  const redoOptions = {
    ...o,
    ...session,
    lookup,
    pull: async () => ({
      ...applied,
      entries,
      revision: (await clean.read(spaceId)).revision,
      closingDue: false,
    }),
  };
  await pushPending(redoOptions);
  const repaired = (await clean.read(spaceId)).queue.find(
    (copy) => copy.record.recordId === queued.record.recordId && copy.record.version === 2,
  );
  expect(repaired?.record).toMatchObject({
    recordId: queued.record.recordId,
    epoch: 2,
    version: 2,
  });
  expect(repaired?.redoneAt).toEqual([0, 2]);
  const checkpointRedo = (await clean.read(spaceId)).queue.find(
    (copy) => copy.record.recordId === checkpoint.recordId && copy.record.version === 2,
  )?.record;
  if (!checkpointRedo) throw Error();
  const openedCheckpoint = C.verifyRecord(checkpointRedo, {
    ...second,
    keys: [g.hk, g.ek, joined.ek, rotated.ek],
    canWrite: () => true,
  });
  expect(openedCheckpoint).toMatchObject({ inner: { payload: { kind: 'checkpoint' } } });
  if (openedCheckpoint.status !== 'verified') throw Error();
  expect(openedCheckpoint.inner.seen[removedDevice]).toBe(12);
  const saved = await clean.read(spaceId);
  const reloaded = new MemoryLocalStore();
  await reloaded.transact(spaceId, (d) => Object.assign(d, saved));
  await reloaded.transact(spaceId, (d) => {
    const tail = d.queue.at(-1);
    if (!tail) throw Error();
    tail.receipt = { outcome: 'refused_stub', seq: tail.record.devSeq, reason: 'conflict' };
  });
  await pushPending({
    ...redoOptions,
    store: reloaded,
    pull: async () => ({
      ...applied,
      entries,
      revision: (await reloaded.read(spaceId)).revision,
      closingDue: false,
    }),
  });
  expect(
    (await reloaded.read(spaceId)).queue.find(
      (copy) => copy.record.recordId === queued.record.recordId && copy.record.version === 2,
    )?.record.version,
  ).toBe(2);

  const counters = (await reloaded.read(spaceId)).counters.get(deviceId);
  const epochTwo = [...applied.replay.history.values()].at(-1);
  if (!counters || !epochTwo?.bundle) throw Error();
  const transition = await C.buildTransition(
    { deviceId, user: a.user, store: signer },
    {
      spaceId,
      counters,
      seen: {},
      state: epochTwo.state,
      ek: epochTwo.bundle.ek,
      parent: epochTwo.record,
      recipients: [a.recipient, b.recipient],
    },
    {},
  );
  const batchId = transition.records[0]?.recordId;
  if (!batchId) throw Error();
  await reloaded.transact(spaceId, (d) => {
    d.counters.set(deviceId, transition.counters);
    d.queue.push(
      ...transition.records.map((record) => ({
        record,
        deleted: false,
        batchId,
        queuedAt: 1,
        attempts: 0,
        notBefore: 0,
        redoneAt: [],
        receipt: {
          outcome: 'refused_stub' as const,
          seq: record.devSeq,
          reason: 'conflict' as const,
        },
      })),
    );
  });
  const atEpochTwo = {
    ...redoOptions,
    store: reloaded,
    pull: async () => ({
      ...applied,
      entries,
      revision: (await reloaded.read(spaceId)).revision,
      closingDue: false,
      transition: () => ({ recipients: [a.recipient, b.recipient], change: {} }),
    }),
  };
  await pushPending(atEpochTwo);
  const withdrawal = (await reloaded.read(spaceId)).queue.find(
    (copy) => copy.record.recordId === batchId && copy.record.version === 2,
  );
  if (!withdrawal) throw Error();
  await reloaded.transact(spaceId, (d) => {
    const copy = d.queue.find(
      (candidate) => candidate.record.recordId === batchId && candidate.record.version === 2,
    );
    if (!copy) throw Error();
    copy.receipt = { outcome: 'refused_stub', seq: copy.record.devSeq, reason: 'conflict' };
  });
  const withdrawalState = await reloaded.read(spaceId);
  const afterWithdrawalReload = new MemoryLocalStore();
  await afterWithdrawalReload.transact(spaceId, (d) => Object.assign(d, withdrawalState));
  const savedBatchIds = new Set(
    withdrawalState.queue.flatMap((copy) => (copy.batchId ? [copy.batchId] : [])),
  );
  const refusedWarnings = await pushPending({
    ...atEpochTwo,
    store: afterWithdrawalReload,
    pull: async () => ({
      ...applied,
      entries,
      revision: (await afterWithdrawalReload.read(spaceId)).revision,
      closingDue: false,
      transition: () => ({ recipients: [a.recipient, b.recipient], change: {} }),
    }),
  });
  const terminal = (await afterWithdrawalReload.read(spaceId)).queue.filter(
    (copy) => copy.record.recordId === batchId,
  );
  expect(refusedWarnings).toContainEqual({ code: 'W12', spaceId, recordId: batchId });
  expect(terminal.map((copy) => [copy.record.version, copy.receipt?.outcome])).toEqual([
    [1, 'refused_stub'],
    [2, 'refused_stub'],
  ]);
  expect(
    (await afterWithdrawalReload.read(spaceId)).queue
      .flatMap((copy) => (copy.batchId ? [copy.batchId] : []))
      .every((id) => savedBatchIds.has(id)),
  ).toBe(true);
  expect(
    (await afterWithdrawalReload.read(spaceId)).queue.some(
      (copy) => copy.batchId && copy.batchId !== batchId,
    ),
  ).toBe(true);
});

it.each([
  'race',
  'same epoch',
  'missing receipt',
  'pulled stub',
  'stranded',
  'row receipt',
  'active device',
  'write permission',
  'transactional permission',
  'latest copy',
] as const)('withdrawal retry through a restarted durable queue: %s', async (scenario) => {
  const a = await person('alice', 1);
  const b = await person('bob', 2);
  const fresh = await person('alice', 3, { uek: a.uek, umk: a.umk });
  const start = { devSeq: 0, prevHash: C.GENESIS_PREV_HASH };
  const g = await C.buildGenesis(a.w, { spaceId, counters: start, seen: {} }, a.recipient);
  const recipients = [a.recipient, b.recipient];
  const view = (t: C.BuiltTransition, counters = t.counters) => ({
    spaceId,
    counters,
    state: t.state,
    ek: t.ek,
    seen: {},
    parent: C.chainLinkOf(t.records.at(-1) as C.RecordEnvelope),
    recipients,
  });
  const joined = await C.buildTransition(a.w, view(g), {
    adds: [{ ...b.user, role: 'admin', history: 'all' }],
  });
  const entries: (C.HeldRow | (C.HeldStub & { stub: ReturnType<typeof C.stubOf> }))[] = [];
  const publish = (record: C.RecordEnvelope, refused: boolean) => {
    const seq = entries.length + 1;
    const ctx = record.authorDeviceId === a.w.deviceId ? a.ctx : b.ctx;
    entries.push(
      refused ? { seq, stub: C.stubOf(record), author: ctx.author } : { seq, record, ctx },
    );
    return {
      recordId: record.recordId,
      outcome: refused ? 'refused_stub' : 'row',
      seq,
      ...(refused ? { reason: 'conflict' } : {}),
    };
  };
  for (const record of [...g.records, ...joined.records]) publish(record, false);
  const lookup = {
    held: async (deviceId: string) => (deviceId === a.w.deviceId ? a.ctx : b.ctx),
    fetch: async (deviceId: string) => (deviceId === a.w.deviceId ? a.ctx : b.ctx),
  };
  const session = (reader: typeof a, store: MemoryLocalStore | SqliteLocalStore) => ({
    store,
    spaceId,
    lookup,
    deviceId: reader.w.deviceId,
    signer: reader.w.store,
    self: reader.user,
    ownDevices: new Set([reader.w.deviceId]),
    uekSecret: reader.uek.secretKey,
    now: 10,
    fullResync: true,
    spaceKind: 'ledger' as const,
    isRevoked: () => false,
    knownKeys: new Map(reader.user.userId === b.user.userId ? [[0, { ek: g.ek, hk: g.hk }]] : []),
  });
  let epoch = joined.state.epoch;
  const push = async (_space: string, copies: readonly QueuedCopy[]) => ({
    response: {
      results: copies.map(({ record }) =>
        publish(
          record,
          record.epoch !== epoch + (copies[0]?.batchId ? 1 : 0) ||
            (scenario === 'same epoch' && record.version === 2),
        ),
      ),
    },
  });
  const options = (s: ReturnType<typeof session>) => {
    const pull = async () => {
      const applied = await applyEntries({
        ...s,
        entries: entries.map((e) =>
          'stub' in e
            ? { kind: 'stub' as const, stub: e.stub, hints: { seq: e.seq, supersededAt: '' } }
            : {
                kind: 'row' as const,
                record: e.record,
                hints: { seq: e.seq, updatedAt: '', deletedAt: null },
              },
        ),
      });
      return {
        ...applied,
        entries: [...entries],
        revision: (await s.store.read(spaceId)).revision,
        closingDue: false,
      };
    };
    return { ...s, clock: () => 10, baseMs: 10, capMs: 100, push, pull };
  };
  const dir = mkdtempSync(join(tmpdir(), 'moneta-withdrawal-'));
  const path = join(dir, 'mirror.db');
  let handle = openNodeSqlite(path);
  try {
    await migrateMirror(handle);
    let alice = options(session(a, new SqliteLocalStore(handle)));
    const bob = options(session(b, new MemoryLocalStore()));
    expect((await alice.pull()).replay.history.size).toBe(2);
    expect((await bob.pull()).replay.history.size).toBe(2);
    await alice.store.transact(spaceId, (d) => d.counters.set(a.w.deviceId, joined.counters));
    await bob.store.transact(spaceId, (d) => d.counters.set(b.w.deviceId, start));
    const raced = await C.buildTransition(a.w, view(joined), {});
    await enqueueSigned(alice, { batch: raced });
    const target = raced.records[0]!.recordId;
    const rotate = async (parent: C.BuiltTransition, counters: C.Counters) => {
      const rotation = await C.buildTransition(
        b.w,
        { ...view(parent, counters), seen: { [a.w.deviceId]: joined.counters.devSeq } },
        {},
      );
      await enqueueSigned(bob, { batch: rotation });
      await pushPending(bob);
      epoch = rotation.state.epoch;
      expect((await bob.pull()).replay.history.size).toBe(epoch + 1);
      return rotation;
    };
    const first = await rotate(joined, start);
    await pushPending(alice);
    const copies = async () =>
      (await alice.store.read(spaceId)).queue.filter((q) => q.record.recordId === target);
    expect((await copies()).map((q) => [q.record.version, q.receipt?.outcome])).toEqual([
      [1, 'refused_stub'],
      [2, undefined],
    ]);

    const second = scenario === 'same epoch' ? first : await rotate(first, first.counters);
    // Persist the refusal before the repair pull, simulating termination at that boundary.
    await pushPending({
      ...alice,
      pull: async () => {
        const snapshot = await alice.pull();
        expect(snapshot.replay.history.has(second.state.epoch)).toBe(true);
        expect(snapshot.warnings.some((w) => w.code === 'W5')).toBe(true);
        return { ...snapshot, closingDue: true };
      },
    });
    expect((await copies()).map((q) => [q.record.version, q.receipt?.outcome])).toEqual([
      [1, 'refused_stub'],
      [2, 'refused_stub'],
    ]);
    if (
      scenario === 'missing receipt' ||
      scenario === 'pulled stub' ||
      scenario === 'stranded' ||
      scenario === 'row receipt' ||
      scenario === 'latest copy'
    ) {
      let laterCopy: C.RecordEnvelope | undefined;
      if (scenario === 'latest copy') {
        const q = (await alice.store.read(spaceId)).queue.find(
          (q) => q.record.recordId === target && q.record.version === 2,
        );
        if (!q) throw Error();
        const link = C.chainLinkOf(q.record);
        laterCopy = await C.encryptRecord(
          {
            ...link,
            version: 3,
            epoch: second.state.epoch,
            devSeq: link.devSeq + 1,
            prevHash: C.recordHash(link, q.record.nonce, link.ciphertextHash),
          },
          {
            payload,
            deleted: false,
            seen: { [a.w.deviceId]: link.devSeq },
            keyringHead: C.keyringHeadOf(C.chainLinkOf(second.records.at(-1) as C.RecordEnvelope)),
          },
          second.ek,
          a.w.store,
        );
      }
      await alice.store.transact(spaceId, (d) => {
        const q = d.queue.find((q) => q.record.recordId === target && q.record.version === 2)!;
        if (scenario === 'missing receipt') {
          q.receipt = null;
          q.notBefore = 100;
        } else if (scenario === 'pulled stub') {
          d.queue = d.queue.filter((q) => q.record.recordId !== target);
        } else if (scenario === 'row receipt') {
          q.receipt = { outcome: 'row', seq: q.receipt!.seq, reason: null };
        } else if (scenario === 'latest copy') {
          if (!laterCopy) throw Error();
          d.queue.push({
            record: laterCopy,
            deleted: false,
            batchId: null,
            queuedAt: 1,
            attempts: 0,
            notBefore: 0,
            redoneAt: [],
            receipt: { outcome: 'row', seq: 999, reason: null },
          });
          d.counters.set(a.w.deviceId, {
            devSeq: laterCopy.devSeq,
            prevHash: C.recordHash(
              C.chainLinkOf(laterCopy),
              laterCopy.nonce,
              C.chainLinkOf(laterCopy).ciphertextHash,
            ),
          });
        } else {
          q.redoneAt = [first.state.epoch];
        }
      });
    }
    handle.close();
    handle = openNodeSqlite(path);
    alice = options(session(a, new SqliteLocalStore(handle)));
    const sign = vi.spyOn(alice.signer, 'sign');
    const guard = vi.spyOn(permission, 'decideWrite');
    const allowed = { allowed: true, blocks: [], badges: [] };
    const blocked = {
      allowed: false,
      blocks: [{ code: 'W23' as const, deviceIds: [], recordIds: [target] }],
      badges: [],
    };
    if (scenario === 'write permission') guard.mockReturnValue(blocked);
    if (scenario === 'transactional permission')
      guard.mockReturnValueOnce(allowed).mockReturnValueOnce(allowed).mockReturnValue(blocked);
    if (scenario === 'active device') guard.mockReturnValue(allowed);
    const warnings = await pushPending(
      scenario === 'active device'
        ? {
            ...alice,
            pull: async () => {
              const snapshot = await alice.pull();
              return {
                ...snapshot,
                entries: snapshot.entries.filter(
                  (e) => ('stub' in e ? e.stub : e.record).authorDeviceId !== a.w.deviceId,
                ),
              };
            },
          }
        : alice,
    ).finally(() => {
      guard.mockRestore();
    });
    if (
      scenario === 'active device' ||
      scenario === 'write permission' ||
      scenario === 'transactional permission' ||
      scenario === 'row receipt'
    ) {
      expect((await copies()).map((q) => q.record.version)).toEqual([1, 2]);
      if (scenario === 'transactional permission') expect(sign).toHaveBeenCalled();
      else expect(sign).not.toHaveBeenCalled();
      return;
    }
    if (scenario === 'latest copy') {
      expect((await copies()).map((q) => q.record.version)).toEqual([1, 2, 3]);
      expect(sign).not.toHaveBeenCalled();
      return;
    }
    if (scenario === 'same epoch' || scenario === 'missing receipt' || scenario === 'pulled stub') {
      expect((await copies()).map((q) => q.record.version)).toEqual(
        scenario === 'pulled stub' ? [] : [1, 2],
      );
      if (scenario !== 'pulled stub')
        expect(warnings).toContainEqual({ code: 'W12', spaceId, recordId: target });
      return;
    }
    await pushPending(alice);
    expect((await copies()).at(-1)).toMatchObject({
      record: { version: 3, epoch: second.state.epoch },
      receipt: { outcome: 'row' },
    });
    for (const reader of [alice, bob, options(session(fresh, new MemoryLocalStore()))]) {
      const result = await reader.pull();
      expect(result.replay.history.get(epoch)?.state).toEqual(second.state);
      expect(result.warnings.filter((w) => w.code === 'W5')).toEqual([]);
    }
  } finally {
    handle.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
