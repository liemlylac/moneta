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
const alice = await person('alice');
const bob = await person('bob');
const carol = await person('carol');
const everyone = [alice, bob, carol];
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
  adds: [member(bob, 'admin'), member(carol)],
});
const base = [...g.records, ...t1.records];

const money = { kind: 'transaction', amount: 1, currency: 'VND', occurredAt: 1 };
type Over = {
  header?: Partial<C.RecordHeader>;
  deleted?: boolean;
};
// Each author keeps one chain per writer object, as a device does.
function writer(p: P, from: C.Counters = START) {
  let counters = from;
  return async (epoch: number, o: Over = {}): Promise<C.RecordEnvelope> => {
    const header = { spaceId: SPACE, recordId: id(next++), version: 1, schemaVersion: 1, epoch };
    const own = { authorDeviceId: p.w.deviceId, devSeq: counters.devSeq + 1 };
    const inner = {
      payload: o.deleted ? null : money,
      deleted: o.deleted ?? false,
      seen: {},
      keyringHead: headOf(t1),
    };
    const full = { ...header, ...own, prevHash: counters.prevHash, ...o.header };
    const record = await C.encryptRecord(full, inner, t1.ek, p.w.store);
    counters = after(record);
    return record;
  };
}
let clock = 0;
const row = (record: C.RecordEnvelope) => ({
  kind: 'row' as const,
  record,
  hints: { seq: ++clock, updatedAt: '2026-12-01T00:00:00.000Z', deletedAt: null },
});
function client() {
  const store = new MemoryLocalStore();
  const known = new Map(everyone.map((p) => [p.w.deviceId, p.ctx]));
  const lookup = {
    held: (device: string) => Promise.resolve(known.get(device)),
    fetch: () => Promise.resolve(undefined),
  };
  const apply = (records: C.RecordEnvelope[]) =>
    applyEntries({
      ...{ store, lookup, spaceId: SPACE, spaceKind: 'ledger', self: alice.user },
      ...{ ownDevices: new Set([alice.w.deviceId]), uekSecret: alice.uek.secretKey },
      ...{ fullResync: true, now: 1000 },
      entries: records.map(row),
    });
  const read = () => store.read(SPACE);
  return { apply, read };
}

it.each([false, true])(
  'keeps a keyring record against later versions (decoy first: %s)',
  async (decoyFirst) => {
    const c = client();
    const genuine = t1.records[0] as C.RecordEnvelope;
    const write = writer(carol);
    const header = (version: number) => ({ recordId: genuine.recordId, version });
    const decoy = await write(1, { header: header(1) });
    const edit = await write(1, { header: header(2) });
    const deletion = await write(1, { header: header(2), deleted: true });
    const sibling = await write(1);
    await c.apply(decoyFirst ? [decoy, ...base] : [...base, decoy]);
    await c.apply([edit, deletion, sibling]);
    const data = await c.read();
    expect(data.winners.get(genuine.recordId)).toMatchObject({
      record: genuine,
      state: 'verified',
    });
    expect(data.versions.get(genuine.recordId)).toEqual({
      version: 1,
      authorDeviceId: genuine.authorDeviceId,
    });
    expect([...data.rejected.values()].map(({ reason }) => reason)).toEqual([
      'bad_payload',
      'bad_payload',
    ]);
    expect(data.winners.get(sibling.recordId)).toMatchObject({
      record: sibling,
      state: 'verified',
    });
  },
);

it('keeps a valid withdrawal over a held keyring row skipped', async () => {
  const c = client();
  const genuine = t1.records[0] as C.RecordEnvelope;
  const withdrawal = await C.buildWithdrawal(alice.w, view(t1), genuine);
  await c.apply(base);
  const result = await c.apply(withdrawal.records);
  const data = await c.read();
  expect(result.replay.verdicts.get(headOf(withdrawal).hash)).toEqual({
    state: 'skipped',
    reason: 'W22',
  });
  expect(data.rejected.size).toBe(0);
  expect(data.winners.get(genuine.recordId)).toMatchObject({ record: genuine, state: 'verified' });
});

it('accepts later versions of an ordinary record', async () => {
  const c = client();
  const write = writer(carol);
  const original = await write(1);
  const edit = await write(1, { header: { recordId: original.recordId, version: 2 } });
  const deletion = await write(1, {
    header: { recordId: original.recordId, version: 3 },
    deleted: true,
  });
  await c.apply([...base, original, edit]);
  expect((await c.read()).winners.get(original.recordId)).toMatchObject({
    record: edit,
    state: 'verified',
  });
  await c.apply([deletion]);
  const data = await c.read();
  expect(data.winners.get(original.recordId)).toMatchObject({
    record: deletion,
    state: 'verified',
  });
  expect(data.rejected.size).toBe(0);
});
