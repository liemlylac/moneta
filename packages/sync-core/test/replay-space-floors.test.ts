import * as C from '@moneta/crypto';
import { expect, it } from 'vitest';
import { replaySpace, type SpaceReplayInput } from '../src/sync/replay.js';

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
  extra: Partial<SpaceReplayInput> = {},
  p: P = alice,
): SpaceReplayInput => ({
  ...{ spaceId: SPACE, entries, self: p.user, uekSecret: p.uek.secretKey },
  ...{ ownDevices: new Set<string>(), isRevokedAbove: () => false, fullResync: true },
  ...extra,
});
const run = (entries: C.Held[], extra: Partial<SpaceReplayInput> = {}) =>
  replaySpace(input(entries, extra));
const outcome = (r: ReturnType<typeof run>) => [
  [...r.history.keys()].join(),
  r.floors,
  r.warnings.map((w) => w.code).join(),
];

it('keeps an incomplete transition pending when its floor supplier is later removed', async () => {
  const t1 = await C.buildTransition(alice.w, view(g), add(bob));
  const cp = await floor(bob, t1, START, { [GHOST]: 1 });
  const t2 = await needing(t1, t1.counters, 1, add(carol));
  const removal = await C.buildTransition(alice.w, view(t2), { removes: [bob.user] });
  const entries = [...rows(g), ...rows(t1), ...rows(cp, bob), ...rows(t2)];
  expect(outcome(run(entries))).toEqual(['0,1,2', { [GHOST]: 1 }, '']);
  expect(outcome(run([...entries, ...rows(removal)]))).toEqual(['0,1', {}, 'W5']);
});

it('replays the first transition on a fresh device while retaining a newly active stub', async () => {
  const lost = rows(await rec(bob, g, START, { n: 1 }), bob).map(stub);
  const cp = await floor(alice, g, g.counters, { [GHOST]: 1, [bob.w.deviceId]: 1 });
  const joins = await needing(g, after(cp), 1, add(bob));
  const entries = [...rows(g), ...rows(cp), ...lost, ...rows(joins)];
  const result = run(entries);
  expect(result.status).toBe('published');
  expect(outcome(result)).toEqual(['0,1', { [GHOST]: 1 }, '']);
  expect(result.pins.get(1)).toEqual(C.keyringHeadOf(C.chainLinkOf(last(joins))));
});
