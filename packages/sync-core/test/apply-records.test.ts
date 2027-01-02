import * as C from '@moneta/crypto';
import { describe, expect, it } from 'vitest';
import type { AuthorContext } from '../src/local/authorship.js';
import { MemoryLocalStore } from '../src/local/memory-store.js';
import { applyEntries, type ApplyInput } from '../src/sync/apply-records.js';

const id = (n: number) => `01890a5d-ac96-774b-bcce-b3024${String(n).padStart(7, '0')}`;
const SPACE = id(0);
let next = 100;
async function person(name: string) {
  const user = { userId: `u_${name}`, serverName: 'a.example' };
  const { uek, umk } = C.generateUserKeys();
  const store = new C.MemoryKeyStore();
  const deviceId = id(next++);
  const dskPub = C.publicKeyFromJwk(await store.generateSigningKey());
  const cert = { ...user, deviceId, dskPub, securityLevel: 'software' as const, createdAt: 1 };
  const binding = { ...user, uekPub: uek.publicKey };
  const uekBindingSig = C.signObject(C.uekBindingCodec, binding, umk.secretKey);
  const trust = 'pinned' as const;
  const recipient = { ...binding, uekBindingSig, umkPub: umk.publicKey, trust };
  const certSig = C.signObject(C.deviceCertCodec, cert, umk.secretKey);
  const author = { ...user, umkPub: umk.publicKey, trust };
  const revocation = { user, devices: new Map<string, C.RevokedDevice>() };
  const ctx: AuthorContext = { cert, certSig, author, revocation };
  return { user, uek, ctx, recipient, w: { store, deviceId, user } };
}
type P = Awaited<ReturnType<typeof person>>;
const alice = await person('alice');
const bob = await person('bob');
const carol = await person('carol');
const mallory = await person('mallory');
const dora = await person('dora');
const everyone = [alice, bob, carol, mallory, dora];
const recipients = everyone.map((p) => p.recipient);

const last = (records: C.RecordEnvelope[]) => records.at(-1) as C.RecordEnvelope;
const after = (record: C.RecordEnvelope): C.Counters => {
  const link = C.chainLinkOf(record);
  return { devSeq: link.devSeq, prevHash: C.recordHash(link, link.nonce, link.ciphertextHash) };
};
const headOf = (b: { records: C.RecordEnvelope[] }) =>
  C.keyringHeadOf(C.chainLinkOf(last(b.records)));
const view = (b: C.BuiltTransition, counters = b.counters): C.KeyringView => {
  const parent = C.chainLinkOf(last(b.records));
  return { spaceId: SPACE, seen: {}, recipients, counters, state: b.state, parent, ek: b.ek };
};
const START: C.Counters = { devSeq: 0, prevHash: C.GENESIS_PREV_HASH };
const member = (p: P, role: C.Role = 'member', history: 'all' | 'from-join' = 'from-join') => ({
  ...p.user,
  role,
  history,
});
const space = { spaceId: SPACE, counters: START, seen: {} };
const g = await C.buildGenesis(alice.w, space, alice.recipient);
const t1 = await C.buildTransition(alice.w, view(g), {
  adds: [member(bob, 'admin'), member(carol), member(mallory)],
});
const gone = await C.buildTransition(alice.w, view(t1), { removes: [mallory.user] });
const dropsBob = await C.buildTransition(alice.w, view(t1), { removes: [bob.user] });
const rival = await C.buildTransition(bob.w, view(t1, START), { removes: [mallory.user] });
const base = [...g.records, ...t1.records];

const money = { kind: 'transaction', amount: 1, currency: 'VND', occurredAt: 1 };
type Over = {
  header?: Partial<C.RecordHeader>;
  key?: Uint8Array;
  payload?: unknown;
  deleted?: boolean;
  head?: C.KeyringHead;
  seen?: Record<string, number>;
};
// Each author keeps one chain per writer object, as a device does.
function writer(p: P, from: C.Counters = START) {
  let counters = from;
  return async (epoch: number, o: Over = {}): Promise<C.RecordEnvelope> => {
    const header = { spaceId: SPACE, recordId: id(next++), version: 1, schemaVersion: 1, epoch };
    const own = { authorDeviceId: p.w.deviceId, devSeq: counters.devSeq + 1 };
    const inner = {
      payload: o.deleted ? null : (o.payload ?? money),
      deleted: o.deleted ?? false,
      seen: o.seen ?? {},
      keyringHead: o.head ?? headOf(t1),
    };
    const full = { ...header, ...own, prevHash: counters.prevHash, ...o.header };
    const record = await C.encryptRecord(full, inner, o.key ?? t1.ek, p.w.store);
    counters = after(record);
    return record;
  };
}
// The same record as a newer app would sign it.
async function newer(p: P, r: C.RecordEnvelope): Promise<C.RecordEnvelope> {
  const input = C.recordSigningInput(2, C.recordAad(r), r.nonce, r.ciphertext);
  return { ...r, format: 2, signature: await p.w.store.sign(input) };
}

let clock = 0;
const row = (record: C.RecordEnvelope) => ({
  kind: 'row' as const,
  record,
  hints: { seq: ++clock, updatedAt: '2026-12-01T00:00:00.000Z', deletedAt: null },
});
const stub = (record: C.RecordEnvelope) => ({
  kind: 'stub' as const,
  stub: C.stubOf(record),
  hints: { seq: ++clock, supersededAt: '2026-12-01T00:00:00.000Z' },
});

function client(self: P = alice) {
  const store = new MemoryLocalStore();
  const known = new Map(everyone.map((p) => [p.w.deviceId, p.ctx]));
  const lookup = {
    held: (device: string) => Promise.resolve(known.get(device)),
    fetch: () => Promise.resolve(undefined),
  };
  const apply = (records: (C.RecordEnvelope | object)[], extra: Partial<ApplyInput> = {}) =>
    applyEntries({
      ...{ store, lookup, spaceId: SPACE, spaceKind: 'ledger', self: self.user },
      ...{ ownDevices: new Set([self.w.deviceId]), uekSecret: self.uek.secretKey },
      ...{ fullResync: true, now: 1000 },
      entries: records.map((r) => ('ciphertext' in r ? row(r) : r)) as never,
      ...extra,
    });
  const read = () => store.read(SPACE);
  const of = async (r: C.RecordEnvelope) => {
    const data = await read();
    const held = data.winners.get(r.recordId);
    const version = data.versions.get(r.recordId)?.version;
    return { held: held?.record.version, state: held?.state, guard: version };
  };
  return { store, known, lookup, apply, read, of };
}
const codes = (r: { warnings: { code: string }[] }) => [...new Set(r.warnings.map((w) => w.code))];
const reasons = async (c: ReturnType<typeof client>) =>
  [...(await c.read()).rejected.values()].map((r) => r.reason).sort();
const flip = (b: Uint8Array) => b.map((v, i) => (i === 0 ? v ^ 1 : v));

describe('applyEntries', () => {
  it('commits verified rows with their guards, heads and cursor, then reports them', async () => {
    const c = client();
    const a = await writer(bob)(1);
    const result = await c.apply([...base, a], { cursor: 9 });
    expect(codes(result)).toEqual([]);
    expect(result.incomplete).toBe(false);
    expect(await c.of(a)).toEqual({ held: 1, state: 'verified', guard: 1 });
    const data = await c.read();
    expect([data.cursor, data.revision, data.appliedHeads.size]).toEqual([9, 1, 2]);
    expect(data.deferred).toEqual([]);
    expect(data.winners.get(a.recordId)).toMatchObject({
      ...{ dirty: false, receivedAt: 1000, deletedAt: null },
      updatedAt: Date.parse('2026-12-01T00:00:00.000Z'),
    });
    expect(result.changes).toContainEqual(
      expect.objectContaining({ type: 'verified', record: a, author: bob.user, keyClass: 'ek' }),
    );
    const again = await c.apply([a]);
    expect([again.changes, codes(again), (await c.read()).cursor]).toEqual([[], [], 9]);
  });

  it('keeps the verified row and guard against bad copies, counting each once', async () => {
    const c = client();
    const write = writer(bob);
    const v1 = await write(1);
    await c.apply([...base, v1]);
    const v2 = { recordId: v1.recordId, version: 2 };
    const forged = await write(1, { header: v2 });
    const sealed = await write(1, { header: v2, key: g.ek });
    const shaped = await write(1, { header: v2, payload: { kind: 'transaction' } });
    const sibling = await write(1);
    const page = [{ ...forged, signature: flip(forged.signature) }, sealed, shaped, sibling];
    const result = await c.apply(page);
    expect(await c.of(v1)).toEqual({ held: 1, state: 'verified', guard: 1 });
    expect(await c.of(sibling)).toMatchObject({ held: 1, state: 'verified' });
    expect(await reasons(c)).toEqual(['bad_ciphertext', 'bad_payload', 'bad_signature']);
    expect(result.warnings).toContainEqual(expect.objectContaining({ code: 'W3', count: 3 }));
    const again = await c.apply(page);
    expect(again.warnings).toContainEqual(expect.objectContaining({ code: 'W3', count: 3 }));
    await c.store.transact(SPACE, (d) => {
      d.rejected.clear();
    });
    expect(codes(await c.apply([]))).not.toContain('W3');
  });

  it('never lets an unusable entry abort its siblings', async () => {
    const c = client();
    const write = writer(bob);
    const good = await write(1);
    const bad = await write(1);
    const hints = { seq: 7, recordId: null, authorDeviceId: null };
    const junk = [
      { kind: 'rejected', reason: 'malformed', hints },
      { kind: 'row' },
      { kind: 'bogus' },
      stub({ ...bad, spaceId: id(1) }),
      row({ ...bad, recordId: 'nope' }),
      row({ ...bad, ciphertext: new Uint8Array(3) }),
    ];
    await c.apply([...base, ...junk, good]);
    expect(await c.of(good)).toMatchObject({ held: 1, state: 'verified' });
    expect(await reasons(c)).toEqual(Array(6).fill('malformed'));
    await c.apply(junk.slice(0, 1));
    expect((await c.read()).rejected.size).toBe(6);
  });

  it('rejects an unknown device once and accepts it when the certificate arrives', async () => {
    const c = client();
    const a = await writer(bob)(1);
    c.known.delete(bob.w.deviceId);
    await c.apply([...base, a]);
    expect(await reasons(c)).toEqual(['unknown_device']);
    c.known.set(bob.w.deviceId, bob.ctx);
    const result = await c.apply([a]);
    expect([await reasons(c), codes(result)]).toEqual([[], []]);
    expect(await c.of(a)).toMatchObject({ held: 1 });
    c.known.delete(bob.w.deviceId);
    await c.apply([]);
    expect(await c.of(a)).toMatchObject({ held: 1, state: 'verified' });
  });

  it('withdraws a held row above a revocation cutoff, keeping the guard', async () => {
    const c = client();
    const a = await writer(bob)(1);
    await c.apply([...base, a]);
    const devices = new Map([
      [bob.w.deviceId, { reason: 'compromised' as const, cutoffs: new Map<string, number>() }],
    ]);
    c.known.set(bob.w.deviceId, { ...bob.ctx, revocation: { user: bob.user, devices } });
    const result = await c.apply([]);
    expect(await c.of(a)).toEqual({ held: undefined, state: undefined, guard: 1 });
    expect(result.changes).toEqual([{ type: 'unverified', recordId: a.recordId }]);
    expect(await reasons(c)).toEqual(['revoked_device']);
    expect((await c.read()).evidence.map((e) => e.kind)).toEqual(['record']);
  });

  it('drops a lower replay silently and keeps it as evidence', async () => {
    const c = client();
    const write = writer(bob);
    const v1 = await write(1);
    const v2 = await write(1, { header: { recordId: v1.recordId, version: 2 } });
    await c.apply([...base, v1]);
    await c.apply([v2]);
    const result = await c.apply([v1]);
    expect([codes(result), result.changes, await reasons(c)]).toEqual([[], [], []]);
    expect(await c.of(v1)).toEqual({ held: 2, state: 'verified', guard: 2 });
    expect((await c.read()).evidence).toHaveLength(1);
  });

  it('keeps the held copy on an equal version with another hash', async () => {
    const c = client();
    const first = await writer(bob)(1);
    const second = await writer(bob, after(first))(1, {
      header: { recordId: first.recordId },
    });
    await c.apply([...base, first]);
    await c.apply([second]);
    expect((await c.read()).winners.get(first.recordId)?.record).toEqual(first);
    expect((await c.read()).evidence).toEqual([expect.objectContaining({ record: second })]);
  });

  it('marks a local copy as served when the server echoes it', async () => {
    const c = client();
    const a = await writer(alice, t1.counters)(1);
    await c.apply(base);
    await c.store.transact(SPACE, (d) => {
      const local = { seq: null, state: 'verified' as const, dirty: true, receivedAt: 5 };
      d.winners.set(a.recordId, { record: a, ...local, updatedAt: null, deletedAt: null });
      d.versions.set(a.recordId, { version: 1, authorDeviceId: a.authorDeviceId });
      const queued = { deleted: false, batchId: null, queuedAt: 5, attempts: 0, notBefore: 0 };
      d.queue.push({ record: a, ...queued, redoneAt: [], receipt: null });
    });
    await c.apply([a]);
    const held = (await c.read()).winners.get(a.recordId);
    expect(held).toMatchObject({ seq: clock, dirty: true, receivedAt: 5 });
  });

  it('applies the same copy again after a resync, but not a purged deletion', async () => {
    const c = client();
    const write = writer(bob);
    const live = await write(1);
    const dead = await write(1, { deleted: true });
    await c.apply([...base, live, dead]);
    await c.store.transact(SPACE, (d) => {
      d.winners.clear();
      d.evidence = [];
    });
    await c.apply([...base, live, dead]);
    expect(await c.of(live)).toEqual({ held: 1, state: 'verified', guard: 1 });
    expect(await c.of(dead)).toEqual({ held: undefined, state: undefined, guard: 1 });
  });

  it('rejects a removed member and a stranger, leaving the winner and guard', async () => {
    const c = client();
    const write = writer(bob);
    const v1 = await write(1);
    await c.apply([...base, ...gone.records, v1]);
    const key = { key: gone.ek, head: headOf(gone) };
    const v2 = { header: { recordId: v1.recordId, version: 2 }, ...key };
    const removed = writer(mallory);
    await c.apply([await removed(2, v2), await writer(dora)(2, v2)]);
    expect(await c.of(v1)).toEqual({ held: 1, state: 'verified', guard: 1 });
    expect(await reasons(c)).toEqual(['no_write_rights', 'no_write_rights']);
    const before = await removed(1);
    await c.apply([before]);
    expect(await c.of(before)).toMatchObject({ held: 1, state: 'verified' });
  });

  it('defers an inflated version and applies the genuine next one', async () => {
    const c = client();
    const write = writer(bob);
    const v1 = await write(1);
    await c.apply([...base, v1]);
    const top = await write(1, { header: { recordId: v1.recordId, version: 2 ** 31 - 1 } });
    const result = await c.apply([top]);
    expect(await c.of(v1)).toEqual({ held: 1, state: 'verified', guard: 1 });
    expect((await c.read()).deferred).toEqual([expect.objectContaining({ record: top })]);
    expect([result.incomplete, codes(result)]).toEqual([true, ['W5']]);
    const v2 = await write(1, { header: { recordId: v1.recordId, version: 2 } });
    await c.apply([v2]);
    expect(await c.of(v1)).toEqual({ held: 2, state: 'verified', guard: 2 });
  });

  it('accepts a version without predecessor below the floor of a checkpoint', async () => {
    const c = client();
    const old = await writer(bob)(1, { header: { version: 3 } });
    await c.apply([...base, old]);
    expect((await c.of(old)).held).toBeUndefined();
    const floors = { kind: 'checkpoint', floors: { [bob.w.deviceId]: 1 } };
    const checkpoint = await writer(alice, t1.counters)(1, { payload: floors });
    const result = await c.apply([checkpoint]);
    expect(await c.of(old)).toEqual({ held: 3, state: 'verified', guard: 3 });
    expect(codes(result)).toEqual([]);
  });

  it('promotes deferred copies when a later page brings what they need', async () => {
    const c = client();
    const write = writer(bob);
    const early = await write(2, { key: gone.ek, head: headOf(gone) });
    const v1 = await write(1);
    const v2 = await write(1, { header: { recordId: v1.recordId, version: 2 } });
    await c.apply([...base, early, v2]);
    expect((await c.read()).deferred).toHaveLength(2);
    expect((await c.of(early)).held).toBeUndefined();
    await c.apply([...gone.records, v1]);
    expect(await c.of(early)).toMatchObject({ held: 1, state: 'verified' });
    expect(await c.of(v1)).toEqual({ held: 2, state: 'verified', guard: 2 });
    expect((await c.read()).deferred).toEqual([]);
  });

  it('holds everything until the space has a published state', async () => {
    const c = client();
    const a = await writer(bob)(1);
    const result = await c.apply([a], { cursor: 3 });
    expect([result.replay.status, result.changes]).toEqual(['pending', []]);
    const data = await c.read();
    expect([data.cursor, data.winners.size, data.deferred.length]).toEqual([3, 0, 1]);
    await c.apply(base);
    expect(await c.of(a)).toMatchObject({ held: 1, state: 'verified' });
  });

  it('takes a row after its stub', async () => {
    const c = client();
    const a = await writer(bob)(1);
    const first = await c.apply([...base, stub(a)]);
    expect(codes(first)).toEqual(['W5']);
    const then = await c.apply([a]);
    expect([codes(then), (await c.read()).evidence]).toEqual([[], []]);
    expect(await c.of(a)).toEqual({ held: 1, state: 'verified', guard: 1 });
    const kept = await c.apply([stub(a)]);
    expect([codes(kept), await c.of(a)]).toEqual([[], { held: 1, state: 'verified', guard: 1 }]);
  });

  it('holds a newer format as the winner, keeping the verified copy for W23', async () => {
    const c = client();
    const write = writer(bob);
    const v1 = await write(1);
    await c.apply([...base, v1]);
    const v2 = await newer(bob, await write(1, { header: { recordId: v1.recordId, version: 2 } }));
    const result = await c.apply([v2]);
    expect(await c.of(v1)).toEqual({ held: 2, state: 'newer_format', guard: 2 });
    expect(result.changes).toEqual([{ type: 'stale', recordId: v1.recordId }]);
    const w23 = { code: 'W23', spaceId: SPACE, recordId: v1.recordId, badgeOnly: true };
    expect(result.warnings).toContainEqual({ ...w23, staleCopyShown: true });
    expect((await c.read()).evidence).toEqual([expect.objectContaining({ record: v1 })]);
    const rerun = await c.apply([]);
    expect([rerun.changes, await c.of(v1)]).toEqual([
      [],
      { held: 2, state: 'newer_format', guard: 2 },
    ]);
  });

  it('holds a newer format above the applied epoch without advancing the guard', async () => {
    const c = client();
    const future = await newer(mallory, await writer(mallory)(5));
    const result = await c.apply([...base, future]);
    expect(await c.of(future)).toEqual({ held: 1, state: 'newer_format', guard: undefined });
    expect(result.warnings).toContainEqual(
      expect.objectContaining({ code: 'W23', badgeOnly: false, staleCopyShown: false }),
    );
  });

  it('flags equivocation, keeps the first copy and reports it again on a re-run', async () => {
    const c = client();
    const first = await writer(bob)(1);
    const fork = await writer(bob)(1);
    const sibling = await writer(carol)(1);
    await c.apply([...base, first]);
    for (const page of [[fork, sibling], []]) {
      const result = await c.apply(page);
      expect(result.warnings).toContainEqual(
        expect.objectContaining({ code: 'W9', deviceIds: [bob.w.deviceId] }),
      );
      expect(await reasons(c)).toEqual(['equivocation']);
      expect(await c.of(first)).toMatchObject({ held: 1, state: 'verified' });
      expect((await c.of(fork)).held).toBeUndefined();
    }
    expect(await c.of(sibling)).toMatchObject({ held: 1 });
  });

  it('keeps a from-join joiner to what it may read, with no false W5', async () => {
    const c = client(carol);
    const past = await writer(bob)(0, { key: g.ek, head: headOf(g) });
    const seen = await writer(mallory)(1);
    const hidden = await writer(bob, after(past))(1, { key: t1.hk });
    const result = await c.apply([...base, past, seen, hidden]);
    expect(codes(result)).toEqual([]);
    expect(await c.of(seen)).toEqual({ held: 1, state: 'verified', guard: 1 });
    expect(await c.of(hidden)).toEqual({ held: 1, state: 'hidden', guard: undefined });
    expect((await c.of(past)).held).toBeUndefined();
    const deferred = (await c.read()).deferred.map((d) => d.record.recordId);
    expect(deferred).toContain(past.recordId);
  });

  it('never lets an unreadable copy replace a verified one for a from-join reader', async () => {
    const c = client(carol);
    const write = writer(bob);
    const v1 = await write(1);
    await c.apply([...base, v1]);
    const v2 = await write(1, { header: { recordId: v1.recordId, version: 2 }, key: t1.hk });
    await c.apply([v2]);
    expect(await c.of(v1)).toEqual({ held: 1, state: 'verified', guard: 1 });
    expect((await c.read()).deferred.map((d) => d.record)).toContainEqual(v2);
  });

  it('keeps a lost transition as superseded, without blaming its removed author', async () => {
    const c = client();
    const result = await c.apply([...base, ...dropsBob.records, ...rival.records]);
    expect(await reasons(c)).toEqual([]);
    expect(codes(result)).not.toContain('W3');
    const held = [...(await c.read()).winners.values()];
    const lost = held.filter((w) => w.state === 'superseded').map((w) => w.record);
    expect(lost).toContainEqual(last(rival.records));
    expect((await c.read()).versions.has(last(rival.records).recordId)).toBe(false);
  });

  it('refuses a keyring record from a member who may not write one', async () => {
    const c = client();
    await c.apply(base);
    const genuine = t1.records[0] as C.RecordEnvelope;
    const payload = { kind: 'membership', ...member(dora), action: 'add', historyFrom: 1 };
    const { history: _history, ...add } = payload;
    const copy = await writer(carol)(1, {
      header: { recordId: genuine.recordId },
      payload: add,
    });
    await c.apply([copy]);
    expect((await c.read()).winners.get(genuine.recordId)?.record).toEqual(genuine);
    expect(await reasons(c)).toEqual(['bad_payload']);
  });

  it('keeps the genuine keyring record when a rival copy shares its id and version', async () => {
    const c = client();
    const genuine = t1.records[0] as C.RecordEnvelope;
    const payload = { kind: 'membership', action: 'add', ...dora.user, role: 'member' };
    const copy = await writer(carol)(1, {
      header: { recordId: genuine.recordId },
      payload: { ...payload, historyFrom: 1 },
    });
    await c.apply([...base, copy]);
    expect((await c.read()).winners.get(genuine.recordId)?.record).toEqual(genuine);
  });

  it('checks the membership of a newer format at an applied epoch', async () => {
    const c = client();
    const stranger = await newer(dora, await writer(dora)(1));
    await c.apply([...base, stranger]);
    expect((await c.of(stranger)).held).toBeUndefined();
    expect(await reasons(c)).toEqual(['no_write_rights']);
    const joiner = client(carol);
    const past = await newer(bob, await writer(bob)(0));
    await joiner.apply([...base, past]);
    expect((await joiner.of(past)).held).toBeUndefined();
    expect((await joiner.read()).deferred.map((d) => d.record)).toContainEqual(past);
  });

  it('lets a readable lower version take the slot of an unreadable placeholder', async () => {
    const c = client(carol);
    const write = writer(bob);
    const v1 = await write(1);
    const v2 = await write(1, { header: { recordId: v1.recordId, version: 2 }, key: t1.hk });
    await c.apply([...base, stub(v1), v2]);
    expect(await c.of(v1)).toEqual({ held: 2, state: 'hidden', guard: undefined });
    await c.apply([v1]);
    expect(await c.of(v1)).toEqual({ held: 1, state: 'verified', guard: 1 });
    expect((await c.read()).deferred.map((d) => d.record)).toContainEqual(v2);
  });

  it('keeps the first of two forks that arrived before the space could be judged', async () => {
    const c = client();
    const first = await writer(bob)(1);
    const fork = await writer(bob)(1);
    const early = await c.apply([first, fork]);
    expect(codes(early)).toContain('W9');
    expect(await reasons(c)).toEqual(['equivocation']);
    expect((await c.read()).deferred.map((d) => d.record)).toEqual([first]);
    await c.apply(base);
    expect(await c.of(first)).toMatchObject({ held: 1, state: 'verified' });
    expect((await c.of(fork)).held).toBeUndefined();
  });

  it('keeps every held copy whose author can no longer be looked up', async () => {
    const c = client();
    const write = writer(bob);
    const v1 = await write(1);
    const v2 = await write(1, { header: { recordId: v1.recordId, version: 2 } });
    const late = await write(2, { key: gone.ek });
    const other = await write(1);
    await c.apply([...base, v1, v2, late, stub(other)]);
    const before = await c.read();
    c.known.delete(bob.w.deviceId);
    await c.apply([]);
    const data = await c.read();
    expect(data.winners.get(v1.recordId)?.record).toEqual(v2);
    expect([data.evidence.length, data.deferred.length, data.rejected.size]).toEqual([
      before.evidence.length,
      before.deferred.length,
      0,
    ]);
    const rival = await writer(carol)(1, { header: { recordId: v1.recordId, version: 2 } });
    await c.apply([rival]);
    expect((await c.read()).winners.get(v1.recordId)?.record).toEqual(v2);
    const above = await writer(alice, t1.counters)(1, {
      header: { recordId: v1.recordId, version: 3 },
    });
    await c.apply([above]);
    expect(await c.of(v1)).toEqual({ held: 3, state: 'verified', guard: 3 });
    expect((await c.read()).evidence.map((e) => e.kind === 'record' && e.record)).toContainEqual(
      v2,
    );
  });

  it('moves revoked deferred copies out of the retry list', async () => {
    const c = client();
    const late = await writer(bob)(2, { key: gone.ek });
    await c.apply([...base, late]);
    const devices = new Map([
      [bob.w.deviceId, { reason: 'retired' as const, cutoffs: new Map<string, number>() }],
    ]);
    c.known.set(bob.w.deviceId, { ...bob.ctx, revocation: { user: bob.user, devices } });
    await c.apply([]);
    const data = await c.read();
    expect([data.deferred.length, data.evidence.length]).toEqual([0, 1]);
    expect(await reasons(c)).toEqual(['revoked_device']);
  });

  it('removes a held winner that fails verification', async () => {
    const c = client();
    const alien = await writer(dora)(1);
    await c.apply(base);
    await c.store.transact(SPACE, (d) => {
      const local = { seq: 1, state: 'verified' as const, dirty: false, receivedAt: 1 };
      d.winners.set(alien.recordId, {
        record: alien,
        ...local,
        updatedAt: null,
        deletedAt: null,
      });
    });
    const result = await c.apply([]);
    expect((await c.of(alien)).held).toBeUndefined();
    expect(result.changes).toEqual([{ type: 'unverified', recordId: alien.recordId }]);
    expect(await reasons(c)).toEqual(['no_write_rights']);
  });

  it('takes no floor or sequence claim from a record it refused', async () => {
    const c = client();
    const old = await writer(bob)(1, { header: { version: 3 } });
    const payload = { kind: 'checkpoint', floors: { [bob.w.deviceId]: 1 } };
    const lie = await writer(dora)(1, { payload });
    await c.apply([...base, old, lie]);
    expect((await c.of(old)).held).toBeUndefined();
  });

  it('counts an own queued write as held when accounting sequence numbers', async () => {
    const c = client();
    const write = writer(alice, t1.counters);
    const queued = await write(1);
    const served = await write(1);
    await c.apply(base);
    await c.store.transact(SPACE, (d) => {
      const copy = { deleted: false, batchId: null, queuedAt: 1, attempts: 0, notBefore: 0 };
      d.queue.push({ record: queued, ...copy, redoneAt: [], receipt: null });
    });
    expect(codes(await c.apply([served]))).toEqual([]);
    expect((await c.read()).evidence).toEqual([]);
  });

  it('accepts a personal signature made with an earlier trusted UMK', async () => {
    const c = client();
    const old = C.generateUserKeys().umk;
    const object = { ...bob.user, deviceId: bob.w.deviceId, reason: 'retired' as const };
    const revocation = { ...object, revokedAt: 1, cutoffs: [] };
    const signature = C.signObject(C.deviceRevocationCodec, revocation, old.secretKey);
    const payload = {
      kind: 'device_revocation',
      object: revocation,
      signature: Buffer.from(signature).toString('base64url'),
    };
    const record = await writer(bob)(1, { payload });
    const personal = { spaceKind: 'personal' as const };
    await c.apply([...base, record], personal);
    expect(await reasons(c)).toEqual(['bad_payload']);
    await c.apply([record], { ...personal, trustedUmks: () => [old.publicKey] });
    expect(await c.of(record)).toMatchObject({ held: 1, state: 'verified' });
    expect(await reasons(c)).toEqual([]);
  });

  it('judges a queued copy the server serves back', async () => {
    const c = client();
    const queued = await writer(alice, t1.counters)(1);
    await c.apply(base);
    await c.store.transact(SPACE, (d) => {
      const copy = { deleted: false, batchId: null, queuedAt: 1, attempts: 0, notBefore: 0 };
      d.queue.push({ record: queued, ...copy, redoneAt: [], receipt: null });
    });
    await c.apply([queued]);
    expect(await c.of(queued)).toEqual({ held: 1, state: 'verified', guard: 1 });
  });

  it('keeps the first receipt time of a malformed entry', async () => {
    const c = client();
    const junk = { kind: 'rejected', hints: { seq: 4, recordId: null, authorDeviceId: null } };
    await c.apply([junk]);
    await c.apply([junk], { now: 2000 });
    expect([...(await c.read()).rejected.values()].map((r) => r.receivedAt)).toEqual([1000]);
  });

  it('takes no floor from a revoked device', async () => {
    const c = client();
    const old = await writer(bob)(1, { header: { version: 3 } });
    const payload = { kind: 'checkpoint', floors: { [carol.w.deviceId]: 9 } };
    const floor = { kind: 'checkpoint', floors: { [bob.w.deviceId]: 9 } };
    const checkpoint = await writer(carol)(1, { payload: floor });
    const cutoffs = new Map([[SPACE, 9]]);
    const devices = new Map([[carol.w.deviceId, { reason: 'retired' as const, cutoffs }]]);
    c.known.set(carol.w.deviceId, { ...carol.ctx, revocation: { user: carol.user, devices } });
    await c.apply([...base, old, checkpoint, await writer(mallory)(1, { payload })]);
    expect((await c.of(old)).held).toBeUndefined();
  });

  it('judges a deletion by the kind it deletes', async () => {
    const c = client();
    const write = writer(bob);
    const v1 = await write(1, { payload: { kind: 'checkpoint', floors: {} } });
    const header = { recordId: v1.recordId, version: 2 };
    await c.apply([...base, v1, await write(1, { header, deleted: true, key: t1.hk })]);
    expect(await reasons(c)).toEqual(['bad_payload']);
    expect((await c.of(v1)).held).toBe(1);
  });

  it('does not condemn a record for the failure of a rival copy', async () => {
    const c = client();
    const genuine = await writer(bob)(1);
    const header = { recordId: genuine.recordId };
    const garbage = await writer(carol)(1, { header, key: g.ek });
    await c.apply([...base, genuine, garbage]);
    expect((await c.read()).winners.get(genuine.recordId)?.record).toEqual(genuine);
    expect(await reasons(c)).toEqual(['bad_ciphertext']);
  });

  it('refuses a lost-branch record from a member the winner removed', async () => {
    const c = client();
    const late = writer(bob, after(last(rival.records)));
    const record = await late(2, { key: dropsBob.ek, head: headOf(rival) });
    await c.apply([...base, ...dropsBob.records, ...rival.records, record]);
    expect((await c.of(record)).held).toBeUndefined();
    expect(await reasons(c)).toEqual(['no_write_rights']);
  });

  const epochPayload = (record: C.RecordEnvelope, epoch: number) => {
    const ctx = { ...alice.ctx, canWrite: () => true, keys: [C.kPub(SPACE)] };
    const read = C.verifyRecord(record, ctx);
    return { ...(read.status === 'verified' ? (read.inner.payload as object) : {}), epoch };
  };

  it('defers a keyring record from an epoch it holds no state around', async () => {
    const c = client();
    const far = await writer(carol)(9, {
      key: C.kPub(SPACE),
      payload: epochPayload(last(gone.records), 9),
      head: headOf(rival),
    });
    await c.apply([...base, ...dropsBob.records, ...rival.records, far]);
    expect((await c.read()).deferred.map((d) => d.record)).toContainEqual(far);
    expect(await reasons(c)).toEqual([]);
  });

  it('waits for the rest of an incomplete transition', async () => {
    const c = client();
    const epoch = last(gone.records);
    await c.apply([...base, epoch]);
    expect((await c.of(epoch)).held).toBeUndefined();
    expect((await c.read()).deferred.map((d) => d.record)).toEqual([epoch]);
  });

  it('accepts a member who leaves', async () => {
    const c = client();
    const leave = await C.buildLeave(carol.w, {
      spaceId: SPACE,
      counters: START,
      seen: {},
      parent: C.chainLinkOf(last(t1.records)),
      ek: t1.ek,
      state: t1.state,
    });
    const record = last(leave.records);
    await c.apply([...base, record]);
    expect(await c.of(record)).toEqual({ held: 1, state: 'verified', guard: 1 });
  });

  it('writes nothing below the guard after a resync', async () => {
    const c = client();
    const write = writer(bob);
    const v1 = await write(1);
    const v2 = await write(1, { header: { recordId: v1.recordId, version: 2 } });
    await c.apply([...base, v1, v2]);
    await c.store.transact(SPACE, (d) => {
      d.winners.clear();
      d.evidence = [];
    });
    await c.apply([...base, v1]);
    expect(await c.of(v1)).toEqual({ held: undefined, state: undefined, guard: 2 });
  });

  it('keeps a verified row whose key is no longer held', async () => {
    const c = client(carol);
    const sealed = await writer(bob)(1, { key: t1.hk });
    await c.apply(base);
    await c.store.transact(SPACE, (d) => {
      const local = { seq: 1, state: 'verified' as const, dirty: false, receivedAt: 1 };
      d.winners.set(sealed.recordId, {
        record: sealed,
        ...local,
        updatedAt: null,
        deletedAt: null,
      });
    });
    const result = await c.apply([]);
    expect([await c.of(sealed), result.changes]).toEqual([
      { held: 1, state: 'verified', guard: undefined },
      [],
    ]);
  });

  it('does not let an unsupported version support the next one', async () => {
    const c = client();
    const write = writer(bob);
    const third = await write(1, { header: { version: 3 } });
    const header = { recordId: third.recordId, version: 4 };
    await c.apply([...base, third, await write(1, { header })]);
    expect((await c.of(third)).held).toBeUndefined();
  });

  it('keeps the applied transition against a rival served with a lower seq', async () => {
    const c = client();
    await c.apply([...base, ...gone.records]);
    const before = (await c.read()).appliedHeads;
    const early = rival.records.map((record) => ({ ...row(record), hints: { seq: 0 } }));
    const result = await c.apply(early);
    expect((await c.read()).appliedHeads).toEqual(before);
    expect(result.replay.status).toBe('published');
  });

  it('holds a newer format too while the space has no state', async () => {
    const c = client();
    const future = await newer(bob, await writer(bob)(1));
    await c.apply([future]);
    expect((await c.of(future)).held).toBeUndefined();
  });

  it('takes no claim from a refused record or floor from a deferred one', async () => {
    const c = client();
    const claim = await writer(dora)(1, { seen: { [bob.w.deviceId]: 99 } });
    expect(codes(await c.apply([...base, claim]))).toEqual(['W3']);
    const write = writer(bob);
    await write(1);
    const second = await write(1);
    const payload = { kind: 'checkpoint', floors: { [bob.w.deviceId]: 1 } };
    const checkpoint = await writer(carol)(1, { payload, header: { version: 7 } });
    const result = await c.apply([second, checkpoint]);
    expect(result.warnings).toContainEqual(
      expect.objectContaining({ code: 'W5', deviceIds: [bob.w.deviceId] }),
    );
  });

  it('shows W4 for a malformed member hint instead of throwing', async () => {
    const c = client();
    const result = await c.apply(base, { serverMembers: 'nonsense' });
    expect(codes(result)).toEqual(['W4']);
    expect(codes(await c.apply([], { serverMembers: undefined }))).toEqual([]);
  });

  it('leaves the mirror and record_versions as they were when the commit fails', async () => {
    const c = client();
    const write = writer(bob);
    const v1 = await write(1);
    await c.apply([...base, v1], { cursor: 1 });
    const before = await c.read();
    const v2 = await write(1, { header: { recordId: v1.recordId, version: 2 } });
    const held = c.lookup.held;
    let raced = false;
    c.lookup.held = async (device) => {
      if (!raced) await c.store.transact(SPACE, () => (raced = true));
      return held(device);
    };
    await expect(c.apply([v2], { cursor: 2 })).rejects.toThrow('revision_conflict');
    expect(await c.read()).toEqual({ ...before, revision: before.revision + 1 });
    c.lookup.held = () => Promise.reject(new Error('directory down'));
    await expect(c.apply([v2])).rejects.toThrow('directory down');
    expect((await c.read()).revision).toBe(before.revision + 1);
  });

  it('validates its input before reading anything', async () => {
    const c = client();
    for (const bad of [{ spaceId: 'x' }, { now: -1 }, { cursor: 1.5 }, { spaceKind: 'x' }])
      await expect(c.apply([], bad as Partial<ApplyInput>)).rejects.toThrow();
    expect((await c.read()).revision).toBe(0);
  });

  const queue = (c: ReturnType<typeof client>, records: C.RecordEnvelope[], winner = true) =>
    c.store.transact(SPACE, (d) => {
      const copy = { deleted: false, batchId: null, queuedAt: 1, attempts: 0, notBefore: 0 };
      const local = { seq: null, state: 'verified' as const, dirty: true, receivedAt: 1 };
      for (const record of records) {
        const { recordId, version, authorDeviceId } = record;
        d.queue.push({ record, ...copy, redoneAt: [], receipt: null });
        if (!winner) continue;
        d.winners.set(recordId, { record, ...local, updatedAt: null, deletedAt: null });
        d.versions.set(recordId, { version, authorDeviceId });
      }
    });

  // A certified non-member signs a readable `epoch` payload under another record's id.
  const squat = async (target: C.RecordEnvelope) =>
    writer(dora)(1, {
      header: { recordId: target.recordId, version: target.version },
      key: C.kPub(SPACE),
      payload: epochPayload(last(gone.records), 1),
    });

  it('applies a rival transition over an own queued one that was never served', async () => {
    const c = client();
    await c.apply(base);
    await queue(c, gone.records);
    const pending = await c.apply([]);
    expect([pending.replay.history.has(2), codes(pending)]).toEqual([false, []]);
    const result = await c.apply(rival.records);
    expect(codes(result)).not.toContain('W16');
    expect(result.replay.pins.get(2)).toEqual(headOf(rival));
    const later = await writer(carol)(2, { key: rival.ek, head: headOf(rival) });
    await c.apply([later]);
    expect(await c.of(later)).toEqual({ held: 1, state: 'verified', guard: 1 });
  });

  it('never judges a copy that is only queued', async () => {
    const c = client();
    const queued = await writer(alice, t1.counters)(1);
    await c.apply(base);
    await queue(c, [queued], false);
    await c.apply([]);
    expect((await c.of(queued)).held).toBeUndefined();
  });

  it('keeps an unserved local copy against an equal served one', async () => {
    const c = client();
    const local = await writer(alice, t1.counters)(1);
    const other = await writer(alice, after(local))(1, { header: { recordId: local.recordId } });
    await c.apply(base);
    await queue(c, [local]);
    await c.apply([other]);
    expect((await c.read()).winners.get(local.recordId)?.record).toEqual(local);
  });

  it('keeps a verified record when a stranger signs an epoch payload under its id', async () => {
    const c = client();
    const genuine = await writer(bob)(1);
    await c.apply([...base, genuine]);
    const result = await c.apply([await squat(genuine)]);
    expect(await c.of(genuine)).toEqual({ held: 1, state: 'verified', guard: 1 });
    expect((await c.read()).winners.get(genuine.recordId)?.record).toEqual(genuine);
    expect([result.changes, await reasons(c)]).toEqual([[], ['no_write_rights']]);
    const header = { recordId: genuine.recordId, version: 2 };
    await c.apply([await writer(carol)(1, { header })]);
    expect(await c.of(genuine)).toEqual({ held: 2, state: 'verified', guard: 2 });
  });

  it('leaves the epoch record of a lost branch unverified beside a rival row', async () => {
    const c = client();
    const lost = last(rival.records);
    await c.apply([...base, ...dropsBob.records, ...rival.records, await squat(lost)]);
    const data = await c.read();
    expect(data.winners.get(lost.recordId)).toMatchObject({ record: lost, state: 'superseded' });
    expect(data.versions.has(lost.recordId)).toBe(false);
  });

  it('leaves a format-held epoch record unapplied beside a rival row', async () => {
    const c = client();
    await c.apply(base);
    const future = await newer(bob, await writer(bob)(2));
    const epoch = last(gone.records);
    const result = await c.apply([future, ...gone.records, await squat(epoch)]);
    expect(result.replay.formatHeldEpoch).toBe(2);
    expect((await c.of(epoch)).held).toBeUndefined();
    expect((await c.read()).versions.has(epoch.recordId)).toBe(false);
  });

  it.each(['before', 'after'])(
    'deletes a record although a stranger borrowed its id %s the deletion',
    async (order) => {
      const c = client();
      const write = writer(bob);
      const v1 = await write(1);
      const header = (version: number) => ({ recordId: v1.recordId, version });
      const v2 = await write(1, { header: header(2), deleted: true });
      const v3 = await write(1, { header: header(3), deleted: true });
      const rivalRow = await squat(v1);
      await c.apply([...base, v1]);
      const pages = order === 'before' ? [[rivalRow], [v2, v3]] : [[v2, v3], [rivalRow]];
      for (const page of pages) await c.apply(page);
      expect((await c.read()).winners.get(v1.recordId)?.record).toEqual(v3);
      expect(await c.of(v1)).toEqual({ held: 3, state: 'verified', guard: 3 });
      expect(await reasons(c)).toEqual(['no_write_rights']);
    },
  );

  it('deletes a record it only holds a stub of, although its id was borrowed', async () => {
    const c = client();
    const write = writer(bob);
    const v1 = await write(1);
    const header = { recordId: v1.recordId, version: 2 };
    const v2 = await write(1, { header, deleted: true });
    await c.apply([...base, stub(v1), await squat(v1), v2]);
    expect(await c.of(v1)).toEqual({ held: 2, state: 'verified', guard: 2 });
  });

  it('keeps a superseded record of a member who is not a room admin', async () => {
    const c = client();
    const late = await writer(carol)(2, { key: rival.ek, head: headOf(rival) });
    await c.apply([...base, ...dropsBob.records, ...rival.records, late]);
    expect(await c.of(late)).toMatchObject({ held: 1, state: 'superseded' });
    expect(await reasons(c)).toEqual([]);
  });

  it('keeps a forked stub out of the space assessment', async () => {
    const c = client();
    const first = await writer(bob)(1);
    const header = { recordId: first.recordId, version: 2 };
    const fork = await writer(bob)(1, { header });
    await c.apply([...base, first]);
    expect(codes(await c.apply([stub(fork)]))).toEqual(['W9']);
  });

  it('only badges a stub on top from a revoked device', async () => {
    const c = client();
    const a = await writer(bob)(1);
    const cutoffs = new Map([[SPACE, 9]]);
    const devices = new Map([[bob.w.deviceId, { reason: 'retired' as const, cutoffs }]]);
    c.known.set(bob.w.deviceId, { ...bob.ctx, revocation: { user: bob.user, devices } });
    const result = await c.apply([...base, stub(a)]);
    expect(result.incomplete).toBe(false);
    expect(result.warnings).toContainEqual(
      expect.objectContaining({ code: 'W5', badgeOnly: true, stubOnTop: true }),
    );
  });

  it('reports a change of state on the same copy', async () => {
    const c = client();
    const a = await writer(bob)(1);
    await c.apply([...base, a]);
    await c.store.transact(SPACE, (d) => {
      const held = d.winners.get(a.recordId);
      if (held) d.winners.set(a.recordId, { ...held, state: 'pending_key' });
    });
    const result = await c.apply([]);
    expect(result.changes).toEqual([expect.objectContaining({ type: 'verified', record: a })]);
  });

  it('refuses an edit or a deletion over a keyring record, whatever else borrows its id', async () => {
    const c = client();
    const genuine = t1.records[0] as C.RecordEnvelope;
    const write = writer(carol);
    const header = (version: number) => ({ recordId: genuine.recordId, version });
    await c.apply([...base, await write(1, { header: header(1) })]);
    await c.apply([await write(1, { header: header(2) })]);
    await c.apply([await write(1, { header: header(2), deleted: true })]);
    expect((await c.read()).winners.get(genuine.recordId)?.record).toEqual(genuine);
    expect(await reasons(c)).toEqual(['bad_payload', 'bad_payload']);
  });

  it('knows the target of a deletion that arrives before it', async () => {
    const c = client();
    const write = writer(bob);
    const v1 = await write(1, { payload: { kind: 'checkpoint', floors: {} } });
    const header = { recordId: v1.recordId, version: 2 };
    const sealed = await write(1, { header, deleted: true, key: t1.hk });
    await c.apply([...base, sealed, v1]);
    expect(await reasons(c)).toEqual(['bad_payload']);
    expect((await c.of(v1)).held).toBe(1);
  });
});

it('retains a UUIDv8 author hint but drops unsupported device UUID versions', async () => {
  const c = client();
  const authorDeviceId = C.deriveDeviceId(bob.user, bob.ctx.cert.dskPub);
  const recordId = id(999);
  await c.apply([
    { kind: 'rejected', reason: 'malformed', hints: { seq: 4, recordId, authorDeviceId } },
  ]);
  const wrongVersion = `${authorDeviceId.slice(0, 14)}4${authorDeviceId.slice(15)}`;
  await c.apply([
    {
      kind: 'rejected',
      reason: 'malformed',
      hints: { seq: 5, recordId, authorDeviceId: wrongVersion },
    },
  ]);
  expect([...(await c.read()).rejected.values()]).toEqual([
    { seq: 4, recordId, authorDeviceId, reason: 'malformed', receivedAt: 1000 },
    { seq: 5, recordId, authorDeviceId: null, reason: 'malformed', receivedAt: 1000 },
  ]);
});
