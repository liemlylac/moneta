import * as C from '@moneta/crypto';
import { expect, it } from 'vitest';
import type { AuthorContext } from '../src/local/authorship.js';
import { MemoryLocalStore } from '../src/local/memory-store.js';
import { applyEntries } from '../src/sync/apply-records.js';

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
const [alice, bob, carol] = await Promise.all([person('alice'), person('bob'), person('carol')]);
const everyone = [alice, bob, carol];
const recipients = everyone.map((p) => p.recipient);
const last = (records: C.RecordEnvelope[]) => records.at(-1) as C.RecordEnvelope;

const START: C.Counters = { devSeq: 0, prevHash: C.GENESIS_PREV_HASH };
const space = { spaceId: SPACE, counters: START, seen: {} };
const g = await C.buildGenesis(alice.w, space, alice.recipient);
const view = { ...space, ...g, recipients, parent: C.chainLinkOf(last(g.records)) };
const adds = [bob, carol].map((p) => ({
  ...p.user,
  role: 'member' as const,
  history: 'from-join' as const,
}));
const t1 = await C.buildTransition(alice.w, view, { adds });
const keyringHead = C.keyringHeadOf(C.chainLinkOf(last(t1.records)));
const base = [...g.records, ...t1.records];
const recordId = id(9);
async function write(p: P, version: number, counters = START) {
  const { devSeq, prevHash } = counters;
  const own = { authorDeviceId: p.w.deviceId, devSeq: devSeq + 1, prevHash };
  const header = { ...own, spaceId: SPACE, recordId, version, epoch: 1, schemaVersion: 1 };
  const payload = { kind: 'transaction', amount: version, currency: 'VND', occurredAt: 1 };
  const inner = { payload, deleted: false, seen: {}, keyringHead };
  return C.encryptRecord(header, inner, t1.ek, p.w.store);
}
const first = await write(alice, 1, t1.counters);
const stolen = await write(bob, 2);
const honest = await write(carol, 2);
let clock = 0;
const row = (record: C.RecordEnvelope) => ({
  kind: 'row' as const,
  record,
  hints: { seq: ++clock, updatedAt: '2026-12-01T00:00:00.000Z', deletedAt: null },
});
function client(self: P = alice) {
  const store = new MemoryLocalStore();
  const known = new Map(everyone.map((p) => [p.w.deviceId, p.ctx]));
  const lookup = {
    held: (device: string) => Promise.resolve(known.get(device)),
    fetch: () => Promise.resolve(undefined),
  };
  const apply = (records: C.RecordEnvelope[]) =>
    applyEntries({
      ...{ store, lookup, spaceId: SPACE, spaceKind: 'ledger', self: self.user },
      ...{ ownDevices: new Set([self.w.deviceId]), uekSecret: self.uek.secretKey },
      ...{ fullResync: true, now: 1000 },
      entries: records.map(row),
    });
  const read = () => store.read(SPACE);

  function revoke() {
    const devices = new Map([
      [bob.w.deviceId, { reason: 'compromised' as const, cutoffs: new Map<string, number>() }],
    ]);
    known.set(bob.w.deviceId, { ...bob.ctx, revocation: { user: bob.user, devices } });
  }
  async function state() {
    const data = await read();
    return { winner: data.winners.get(recordId)?.record, guard: data.versions.get(recordId) };
  }
  return { store, read, apply, revoke, state };
}
function expected(winner: C.RecordEnvelope) {
  const { version, authorDeviceId } = winner;
  return { winner, guard: { version, authorDeviceId } };
}
it('EC-364 restores the other author’s copy and accepts a later honest edit', async () => {
  const live = client(),
    fresh = client();
  const rows = [...base, first, stolen];
  await live.apply(rows);
  expect(await live.state()).toEqual(expected(stolen));
  expect((await live.apply([first])).changes).toEqual([]);
  expect(await live.state()).toEqual(expected(stolen));
  live.revoke();
  fresh.revoke();
  const result = await live.apply([]);
  await fresh.apply(rows);
  expect(await live.state()).toEqual(expected(first));
  expect(await live.state()).toEqual(await fresh.state());
  expect(result.changes).toMatchObject([
    { type: 'verified', record: first, author: alice.user, inner: { payload: { amount: 1 } } },
  ]);
  expect([...(await live.read()).rejected.values()]).toMatchObject([
    { reason: 'revoked_device', authorDeviceId: bob.w.deviceId },
  ]);
  await live.apply([honest]);
  expect(await live.state()).toEqual(expected(honest));
});
it('restores the highest remaining version', async () => {
  const c = client();
  const third = await write(bob, 3);
  await c.apply([...base, first, honest, third]);
  expect(await c.state()).toEqual(expected(third));
  c.revoke();
  await c.apply([]);
  expect(await c.state()).toEqual(expected(honest));
});
it('keeps a purged guard when a refused copy never won', async () => {
  const c = client();
  await c.apply([...base, first, honest]);
  await c.store.transact(SPACE, (d) => {
    d.winners.delete(recordId);
  });
  c.revoke();
  expect((await c.apply([stolen, first])).changes).toEqual([]);
  expect(await c.state()).toEqual({ winner: undefined, guard: expected(honest).guard });
  expect([...(await c.read()).rejected.values()]).toMatchObject([{ reason: 'revoked_device' }]);
});

it('restores the losing author at the same version when the tie winner is revoked', async () => {
  const c = client();
  await c.apply([...base, first, honest, stolen]);
  expect(await c.state()).toEqual(expected(stolen));
  c.revoke();
  await c.apply([]);
  expect(await c.state()).toEqual(expected(honest));
});

it('does not release a guard on a later replay if only a stub survived revocation', async () => {
  const c = client();
  await c.apply([...base, first, stolen]);
  await c.store.transact(SPACE, (draft) => {
    draft.evidence = draft.evidence.map((e) =>
      e.kind === 'record' && e.record.recordId === recordId
        ? { kind: 'stub', stub: C.stubOf(e.record), receivedAt: e.receivedAt, seq: e.seq }
        : e,
    );
  });
  c.revoke();
  await c.apply([]);
  const guarded = { winner: undefined, guard: expected(stolen).guard };
  expect(await c.state()).toEqual(guarded);
  expect((await c.apply([first])).changes).toEqual([]);
  expect(await c.state()).toEqual(guarded);
});
