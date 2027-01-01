import * as C from '@moneta/crypto';
import { expect, it, vi } from 'vitest';
import { MemoryLocalStore } from '../../src/local/memory-store.js';
import { applyEntries } from '../../src/sync/apply-records.js';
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
  const { o, write, read } = await fixture();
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
  await pushPending({ ...o });
  await pushPending({ ...o });
  expect((await read()).queue).toHaveLength(4);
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
it('withdraws once, replaces the rotation and leaves refused withdrawals terminal', async () => {
  const { o, s, rotation, read, write } = await fixture();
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
});
it('honors revocation for signing while still draining sealed links', async () => {
  const { o, write, read } = await fixture();
  await write();
  const sign = vi.spyOn(o.signer, 'sign');
  await pushPending({ ...o, isRevoked: () => true });
  expect(sign).not.toHaveBeenCalled();
  expect((await read()).queue[0]?.receipt?.outcome).toBe('refused_stub');
});
