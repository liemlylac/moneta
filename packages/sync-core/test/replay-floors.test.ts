import * as C from '@moneta/crypto';
import { expect, it } from 'vitest';
import { replayWithFloors, type FloorReplayInput } from '../src/sync/replay-floors.js';

const id = (n: number) => `01890a5d-ac96-774b-bcce-b3021${String(n).padStart(7, '0')}`;
const SPACE = id(0);
const GHOST = id(1); // a device whose records were purged
let next = 100;
let clock = 0;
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
  const author = { ...user, umkPub: umk.publicKey, trust };
  const certSig = C.signObject(C.deviceCertCodec, cert, umk.secretKey);
  const ctx = { cert, certSig, author, revocation: { user, devices: new Map() } };
  return { user, uek, ctx, recipient, w: { store, deviceId, user } };
}
type P = Awaited<ReturnType<typeof person>>;
type B = { records: C.RecordEnvelope[] };
const alice = await person('alice');
const bob = await person('bob');
const carol = await person('carol');
const recipients = [alice, bob, carol].map((p) => p.recipient);

const last = (b: B) => b.records.at(-1) as C.RecordEnvelope;
const START: C.Counters = { devSeq: 0, prevHash: C.GENESIS_PREV_HASH };
const after = (b: B): C.Counters => {
  const link = C.chainLinkOf(last(b));
  return { devSeq: link.devSeq, prevHash: C.recordHash(link, link.nonce, link.ciphertextHash) };
};
const view = (b: C.BuiltTransition, counters = b.counters, state = b.state): C.KeyringView => {
  const parent = C.chainLinkOf(last(b));
  return { spaceId: SPACE, seen: {}, recipients, counters, state, parent, ek: b.ek };
};
const add = (p: P) => ({ adds: [{ ...p.user, role: 'member' as const, history: 'all' as const }] });
const g = await C.buildGenesis(
  alice.w,
  { spaceId: SPACE, counters: START, seen: {} },
  alice.recipient,
);

// A record written by hand, under the key of the state it names.
async function rec(
  p: P,
  on: C.BuiltTransition,
  c: C.Counters,
  payload: unknown,
  key = on.ek,
): Promise<B> {
  const header = { spaceId: SPACE, recordId: id(next++), version: 1, schemaVersion: 1 };
  const sealed = { ...header, epoch: on.state.epoch, devSeq: c.devSeq + 1 };
  const keyringHead = C.keyringHeadOf(C.chainLinkOf(last(on)));
  const inner = { payload, deleted: false, seen: {}, keyringHead };
  const full = { ...sealed, authorDeviceId: p.w.deviceId, prevHash: c.prevHash };
  return { records: [await C.encryptRecord(full, inner, key, p.w.store)] };
}
const floor = (p: P, on: C.BuiltTransition, c: C.Counters, floors: C.DevSeqMap) =>
  rec(p, on, c, { kind: 'checkpoint', floors });
// A transition that names a purged dev_seq: it is applied only with a floor.
const needing = (on: C.BuiltTransition, c: C.Counters, n: number, change: C.KeyringChange) =>
  C.buildTransition(alice.w, { ...view(on, c), seen: { [GHOST]: n } }, change);

const rows = (b: B, p: P = alice): C.HeldRow[] =>
  b.records.map((record) => ({ seq: ++clock, record, ctx: p.ctx }));
const stub = (r: C.HeldRow) => ({ ...r, stub: C.chainLinkOf(r.record), author: r.ctx.author });
const input = (
  entries: C.Held[],
  extra: Partial<FloorReplayInput> = {},
  p: P = alice,
): FloorReplayInput => ({
  ...{ spaceId: SPACE, entries, self: p.user, uekSecret: p.uek.secretKey },
  ...{ ownDevices: new Set([p.w.deviceId]), isRevokedAbove: () => false, fullResync: true },
  ...extra,
});
const run = (entries: C.Held[], extra: Partial<FloorReplayInput> = {}) =>
  replayWithFloors(input(entries, extra), C.replayKeyring);
const outcome = (r: ReturnType<typeof run>) => [
  r.chain.map((c) => c.state.epoch).join(),
  r.floors,
  r.warnings.map((w) => w.code).join(),
];
const bundle = (b: C.BuiltTransition) => ({ ek: b.ek, hk: b.hk });

const t1 = await C.buildTransition(alice.w, view(g), add(bob));
const t1c = after(t1);
const t2 = await needing(t1, t1c, 1, add(carol));
const bobCp = await floor(bob, t1, START, { [GHOST]: 1 });
const aliceCp = await floor(alice, t1, t1c, { [GHOST]: 1 });
const base = () => [...rows(g), ...rows(t1)];

it('applies a transition over purged dev_seqs only with a floor, else stays pending with W5', () => {
  expect(outcome(run([...base(), ...rows(bobCp, bob), ...rows(t2)]))).toEqual([
    ...['0,1,2', { [GHOST]: 1 }, ''],
  ]);
  expect(outcome(run([...base(), ...rows(t2)]))).toEqual(['0,1', {}, 'W5']);
});

it('repeats while the floors grow, and takes the highest', async () => {
  const cpA = await floor(alice, g, g.counters, { [GHOST]: 1 });
  const s1 = await needing(g, after(cpA), 1, add(bob));
  const cpB = await floor(alice, s1, s1.counters, { [GHOST]: 2 });
  const s2 = await needing(s1, after(cpB), 2, add(carol));
  const entries = [g, cpA, s1, cpB, s2].flatMap((b) => rows(b));
  expect(outcome(run(entries))).toEqual(['0,1,2', { [GHOST]: 2 }, '']);
});

it('ignores a floor named only under keys of an epoch it has not applied', async () => {
  const bare = await needing(g, g.counters, 1, add(bob));
  const late = await floor(alice, bare, bare.counters, { [GHOST]: 1 });
  const entries = [g, bare, late].flatMap((b) => rows(b));
  const knownKeys = new Map([[1, bundle(bare)]]);
  expect(outcome(run(entries, { knownKeys }))).toEqual(['0', {}, 'W5']);
  const applied = new Map([[1, C.keyringHeadOf(C.chainLinkOf(last(bare)))]]);
  expect(outcome(run(entries, { knownKeys, applied }))).toEqual(['0,1', { [GHOST]: 1 }, '']);
  expect(run(entries, { applied }).floors).toEqual({});
});

it('takes no floor from the rogue epoch record of a removed member', async () => {
  const gone = await C.buildTransition(alice.w, view(t1, t1c), { removes: [bob.user] });
  const stale = { ...view(t1, START), recipients };
  const forged = await C.buildTransition(bob.w, { ...stale, state: asAdmin() }, {});
  const cp = await floor(bob, forged, forged.counters, { [GHOST]: 1 });
  const blocked = await needing(gone, gone.counters, 1, add(carol));
  const entries = [...base(), ...rows(gone), ...rows(forged, bob), ...rows(cp, bob)];
  const r = run([...entries, ...rows(blocked)]);
  expect([r.chain.length, r.floors]).toEqual([3, {}]);
  expect(r.warnings.map((w) => w.code)).toContain('W5');
});
function asAdmin() {
  const members = new Map(t1.state.members);
  members.set(C.memberKey(bob.user), { ...bob.user, role: 'admin' });
  return { ...t1.state, members };
}

it('drops the floor of an author the floor itself shows to be removed', async () => {
  const gone = await C.buildTransition(alice.w, view(t2), { removes: [bob.user] });
  const held = [...base(), ...rows(bobCp, bob), ...rows(t2), ...rows(gone)];
  expect(outcome(run(held))).toEqual(['0,1', {}, 'W5']);
  // Another member naming the same floor keeps the whole chain.
  const needs = await needing(t1, after(aliceCp), 1, add(carol));
  const removal = await C.buildTransition(alice.w, view(needs), { removes: [bob.user] });
  const both = [
    ...base(),
    ...rows(bobCp, bob),
    ...[aliceCp, needs, removal].flatMap((b) => rows(b)),
  ];
  expect(outcome(run(both))).toEqual(['0,1,2,3', { [GHOST]: 1 }, '']);
});

it('drops a floor that passes the stub of an author who is a member in the end', async () => {
  const lost = rows(await rec(bob, g, START, { n: 1 }), bob).map(stub);
  const cp = await floor(alice, g, g.counters, { [GHOST]: 1, [bob.w.deviceId]: 1 });
  const joins = await needing(g, after(cp), 1, add(bob));
  const r = run([...rows(g), ...rows(cp), ...lost, ...rows(joins)]);
  expect(outcome(r)).toEqual(['0,1', { [GHOST]: 1 }, '']);
});

it('refuses revoked and non-member suppliers', async () => {
  const revoked = (deviceId: string, devSeq: number) => deviceId === bob.w.deviceId && devSeq > 9;
  const entries = [...base(), ...rows(bobCp, bob), ...rows(t2)];
  expect(run(entries, { isRevokedAbove: revoked }).floors).toEqual({});
  const outsider = await floor(carol, t1, START, { [GHOST]: 1 });
  expect(run([...base(), ...rows(outsider, carol), ...rows(t2)]).floors).toEqual({});
});

// The same record signed again as a format this client does not read.
async function newerFormat(record: C.RecordEnvelope): Promise<C.RecordEnvelope> {
  const { nonce, ciphertext } = record;
  const signed = C.recordSigningInput(2, C.recordAad(record), nonce, ciphertext);
  return { ...record, format: 2, signature: await alice.w.store.sign(signed) };
}

it('skips what is no readable checkpoint and throws on a forged record', async () => {
  const floors = { [GHOST]: 1 };
  const payload = { kind: 'checkpoint', floors };
  const bad = [
    await floor(alice, t1, t1c, { [GHOST]: 0 }),
    await rec(alice, t1, t1c, payload, C.generateSpaceKey()),
    { records: [await newerFormat(last(aliceCp))] },
  ];
  const found = bad.map((cp) => run([...base(), ...rows(cp), ...rows(t2)]).floors);
  expect(found).toEqual([{}, {}, {}]);
  const [first, ...rest] = base() as [C.HeldRow, ...C.HeldRow[]];
  const forged = { ...first, record: { ...first.record, signature: new Uint8Array(64) } };
  expect(() => run([forged, ...rest])).toThrow(C.RecordError);
});

it('throws on a forged checkpoint whatever the replay verified', () => {
  const [first, ...rest] = rows(bobCp, bob) as [C.HeldRow];
  const forged = { ...first, record: { ...first.record, signature: new Uint8Array(64) } };
  const chain = C.replayKeyring(input(base())).chain;
  expect(() => replayWithFloors(input([forged, ...rest]), () => ({ chain }))).toThrow(
    C.RecordError,
  );
});

it('feeds the floors to the joiner replay as well', async () => {
  const needs = await C.buildTransition(alice.w, view(t1, t1c), add(carol));
  const entries = [...base(), ...rows(needs)];
  const r = replayWithFloors(input(entries, {}, carol), C.admitJoiner);
  expect([r.chain.map((c) => c.state.epoch), r.floors]).toEqual([[2], {}]);
  const seen: C.DevSeqMap[] = [];
  replayWithFloors(input([...base(), ...rows(bobCp, bob), ...rows(t2)]), (i) => {
    seen.push(i.floors ?? {});
    return C.replayKeyring(i);
  });
  expect(seen).toEqual([{}, { [GHOST]: 1 }]);
});

it('rejects a malformed space id or self', () => {
  expect(() => run(base(), { spaceId: 'x' })).toThrow();
  expect(() => run(base(), { self: { userId: '', serverName: 'a.example' } })).toThrow();
});
