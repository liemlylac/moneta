import * as C from '@moneta/crypto';
import { expect, it } from 'vitest';
import { applyEntries } from '../src/sync/apply-records.js';
import { MemoryLocalStore } from '../src/local/memory-store.js';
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
  return { user, uek, ctx, recipient, w: { store, deviceId, user } };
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
const row = (record: C.RecordEnvelope, seq: number) => ({
  kind: 'row' as const,
  record,
  hints: { seq, updatedAt: new Date(seq).toISOString(), deletedAt: null },
});
const lookup = {
  held: (device: string) => Promise.resolve(device === alice.w.deviceId ? alice.ctx : undefined),
  fetch: () => {
    throw new Error('offline');
  },
};
const session = { spaceId, spaceKind: 'ledger' as const, lookup, self: alice.user };
const ownDevices = new Set([alice.w.deviceId]);
const input = { ...session, ownDevices, uekSecret: alice.uek.secretKey, now: 1, fullResync: true };
const base = g.records.map((record, i) => row(record, i + 1));

it('returns identical readable evidence in either order and on offline replay', async () => {
  const bytes = C.recordSigningInput(2, C.recordAad(v2), v2.nonce, v2.ciphertext);
  const future = { ...v2, format: 2, signature: await alice.w.store.sign(bytes) };
  const first = row(v1, 20),
    second = row(future, 21);
  for (const [a, b] of [
    [first, second],
    [second, first],
  ] as const) {
    const store = new MemoryLocalStore();
    const apply = (entries: typeof base) => applyEntries({ ...input, store, entries });
    await apply([...base, a]);
    const result = await apply([b]);
    expect(result.judged.get(recordId)).toEqual([
      { record: v1, author: alice.user, inner, seq: 20, updatedAt: 20 },
    ]);
    const before = await store.read(spaceId);
    expect(before.versions.get(recordId)?.version).toBe(2);
    expect(before.winners.get(recordId)?.updatedAt).toBe(21);
    const again = await apply([]);
    expect(again.changes).toEqual([]);
    expect(again.judged).toEqual(result.judged);
    expect((await store.read(spaceId)).winners).toEqual(before.winners);
    expect((await store.read(spaceId)).versions).toEqual(before.versions);
  }
});
it('excludes a stranger, a gap, an equivocation and a bad signature even on replay', async () => {
  const other = await person('other', 2);
  const stranger = await C.encryptRecord(
    { ...header, ...counters, devSeq: 1, authorDeviceId: other.w.deviceId, recordId: id(6) },
    inner,
    g.ek,
    other.w.store,
  );
  const gap = await C.encryptRecord({ ...edit, version: 3 }, inner, g.ek, alice.w.store);
  const fork = await C.encryptRecord({ ...header, recordId: id(7) }, inner, g.ek, alice.w.store);
  const bad = { ...v2, signature: new Uint8Array(64) };
  const store = new MemoryLocalStore();
  const held = (device: string) =>
    device === other.w.deviceId ? Promise.resolve(other.ctx) : lookup.held(device);
  const entries = [
    ...base,
    row(v1, 20),
    row(stranger, 21),
    row(gap, 22),
    row(fork, 23),
    row(bad, 24),
  ];
  for (const page of [entries, []]) {
    const result = await applyEntries({
      ...input,
      store,
      lookup: { ...lookup, held },
      entries: page,
    });
    expect(result.judged.get(recordId)?.map((c) => c.record)).toEqual([v1]);
    expect(result.judged.has(id(6))).toBe(false);
    expect(result.judged.has(id(7))).toBe(false);
  }
  const heldSpace = await store.read(spaceId);
  expect(heldSpace.deferred.map((d) => d.record)).toEqual([gap]);
  expect([...heldSpace.rejected.values()].map((r) => r.reason).sort()).toEqual([
    'bad_signature',
    'equivocation',
    'no_write_rights',
  ]);
  const offline = { ...lookup, held: () => Promise.resolve(undefined) };
  expect((await applyEntries({ ...input, store, lookup: offline, entries: [] })).judged.size).toBe(
    0,
  );
});
