import { v7 as uuidv7 } from 'uuid';
import { expect, it } from 'vitest';
import { publicKeyFromJwk } from '../src/device-keystore.js';
import * as I from '../src/identity.js';
import * as K from '../src/keyring.js';
import { admitJoiner } from '../src/keyring-joiner.js';
import { replayKeyring, type HeldRow, type Verdict } from '../src/keyring-replay.js';
import * as W from '../src/keyring-writer.js';
import * as R from '../src/records.js';
import { MemoryKeyStore } from '../src/testing/memory-keystore.js';
import { writeBlocks } from '../src/write-rules.js';

const SPACE = '01890a5d-ac96-774b-bcce-b30200000e01';
const START: W.Counters = { devSeq: 0, prevHash: R.GENESIS_PREV_HASH };
const people = await Promise.all(
  ['alice', 'bob', 'carol', 'mallory', 'dave'].map(async (name) => {
    const user = { userId: `u_${name}`, serverName: 'a.example' };
    const [{ uek, umk }, store, deviceId] = [I.generateUserKeys(), new MemoryKeyStore(), uuidv7()];
    const dskPub = publicKeyFromJwk(await store.generateSigningKey());
    const cert = { ...user, deviceId, dskPub, securityLevel: 'software' as const, createdAt: 1 };
    const binding = { ...user, uekPub: uek.publicKey };
    const uekBindingSig = I.signObject(I.uekBindingCodec, binding, umk.secretKey);
    const author = { ...user, umkPub: umk.publicKey, trust: 'pinned' as const };
    const certSig = I.signObject(I.deviceCertCodec, cert, umk.secretKey);
    const recipient = { ...binding, ...author, uekBindingSig };
    const ctx = { cert, certSig, author };
    return { user, uek, ctx, recipient, w: { store, deviceId, user } };
  }),
);
type P = (typeof people)[number];
type B = { records: R.RecordEnvelope[] };
const [alice, bob, carol, mallory, dave] = people as [P, P, P, P, P];

let clock = 0;
const rows = (b: B, p: P): HeldRow[] =>
  b.records.map((record) => ({ seq: ++clock, record, ctx: p.ctx }));
const lastOf = (b: B) => b.records.at(-1) as R.RecordEnvelope;
const headOf = (b: B) => R.keyringHeadOf(R.chainLinkOf(lastOf(b)));
const idOf = (b: B) => lastOf(b).recordId;
const view = (b: W.BuiltTransition, counters = b.counters): W.KeyringView => {
  const recipients = people.map((p) => p.recipient);
  const parent = R.chainLinkOf(lastOf(b));
  return { spaceId: SPACE, seen: {}, recipients, counters, state: b.state, parent, ek: b.ek };
};
type Over = { recordId?: string; format?: number; payload?: unknown; counters?: W.Counters };
// A record written by hand, under any record_id the signer likes.
async function write(p: P, epoch: number, key: Uint8Array, head: R.KeyringHead, o: Over = {}) {
  const c = o.counters ?? START;
  const header = { spaceId: SPACE, recordId: o.recordId ?? uuidv7(), epoch, schemaVersion: 1 };
  const own = { authorDeviceId: p.w.deviceId, devSeq: c.devSeq + 1, prevHash: c.prevHash };
  const inner = { payload: o.payload ?? { n: 1 }, deleted: false, seen: {}, keyringHead: head };
  const full = { ...header, ...own, version: 1 };
  const record = await R.encryptRecord(full, inner, key, p.w.store);
  if (!o.format) return { records: [record] };
  const input = R.recordSigningInput(2, R.recordAad(record), record.nonce, record.ciphertext);
  return { records: [{ ...record, format: o.format, signature: await p.w.store.sign(input) }] };
}
const space = { spaceId: SPACE, counters: START, seen: {} };
const g = await W.buildGenesis(alice.w, space, alice.recipient);
const member = (p: P, history: 'all' | 'from-join' = 'all', role: K.Role = 'member') => ({
  ...p.user,
  role,
  history,
});
const adds = [member(bob, 'all', 'admin'), member(carol), member(mallory)];
const t1 = await W.buildTransition(alice.w, view(g), { adds });
const kPub = K.kPub(SPACE);
const ra = await W.buildTransition(alice.w, view(t1), {});
const sealedBy = (b: B) => {
  const ctx = { ...alice.ctx, canWrite: () => true, keys: [kPub] };
  const opened = R.verifyRecord(lastOf(b), ctx) as R.VerifiedRecord;
  return (opened.inner.payload as K.EpochPayload).sealed;
};
const epochOf = (epoch: number, sealed = sealedBy(t1)) => ({ kind: 'epoch', epoch, sealed });
// Unopenable, so replay judges it last: in a map by record_id its verdict would win.
const unknownKey = new Uint8Array(32).fill(7);
const rivalOf = (recordId: string) => write(bob, 1, unknownKey, headOf(t1), { recordId });

const knownKeys = new Map([[0, { ek: g.ek, hk: g.hk }]]);
const inputFor = (p: P, entries: HeldRow[]) => ({
  ...{ spaceId: SPACE, entries, self: p.user, uekSecret: p.uek.secretKey },
  ...{ ownDevices: new Set([p.w.deviceId]), isRevokedAbove: () => false, fullResync: false },
});
const base = () => [...rows(g, alice), ...rows(t1, alice)];
const replay = (entries: HeldRow[]) => replayKeyring({ ...inputFor(carol, entries), knownKeys });
const blocked = (entries: HeldRow[], heldW12 = false) => {
  const keyring = replay(entries);
  const epoch = keyring.chain.at(-1)?.state.epoch ?? 0;
  const io = { spaceId: SPACE, entries, knownKeys, keyring, isRevoked: () => false, epoch };
  return writeBlocks({ ...io, heldW12 })
    .map((b) => b.code)
    .join();
};
const said = (v?: Verdict) => [v?.state, v?.reason].filter(Boolean).join(':');
const of = (res: { verdicts: Map<string, Verdict> }, b: B) =>
  said(res.verdicts.get(headOf(b).hash));

it("keeps a member's verdict apart from a non-member's epoch copy, in both arrival orders", async () => {
  const mine = await write(bob, 1, t1.ek, headOf(t1));
  const o = { recordId: idOf(mine), payload: epochOf(2) };
  const rival = await write(dave, 2, kPub, headOf(t1), o);
  const [a, b] = [rows(mine, bob), rows(rival, dave)];
  for (const served of [a.concat(b), b.concat(a)]) {
    const res = replay([...base(), ...served.map((h) => ({ ...h, seq: ++clock }))]);
    expect([of(res, mine), of(res, rival)]).toEqual(['applied', 'skipped:author_not_admin']);
  }
});

it('holds one verdict per row, whether applied, refused, lost or of a newer format', async () => {
  const recordId = idOf(t1);
  const refused = await write(dave, 1, kPub, headOf(g), { recordId });
  const lostCopy = await write(dave, 1, kPub, headOf(g), { recordId, payload: epochOf(1) });
  const held = await write(bob, 1, t1.ek, headOf(t1), { recordId, format: 2 });
  const served = [...rows(refused, dave), ...rows(lostCopy, dave), ...rows(held, bob)];
  const res = replay([...base(), ...served]);
  expect([t1, refused, lostCopy, held].map((b) => of(res, b))).toEqual(
    'applied invalid:bad_payload skipped:author_not_admin pending:newer_format'.split(' '),
  );
  expect(replay(base()).verdicts.size).toBe(replay(base()).records.size);
});

it('keeps W5b for a row, and a transition, pending above the applied epoch', async () => {
  const above = await write(carol, 2, unknownKey, headOf(t1));
  const remove = await W.buildTransition(alice.w, view(t1), { removes: [mallory.user] });
  const pending = rows(remove, alice).slice(-1);
  for (const [served, id] of [
    [rows(above, carol), idOf(above)],
    [pending, idOf(remove)],
  ] as const) {
    const rival = await rivalOf(id);
    expect(blocked([...base(), ...served, ...rows(rival, bob)])).toBe('W5b');
  }
});

it('keeps W20 and W19, both of which read the verdict of an `epoch` record', async () => {
  const rb = await W.buildTransition(bob.w, view(t1, START), { removes: [mallory.user] });
  const onLoser = await write(bob, 1, t1.ek, headOf(rb), { counters: rb.counters });
  const entries = [...base(), ...rows(ra, alice), ...rows(rb, bob), ...rows(onLoser, bob)];
  const before = blocked(entries);
  expect(before).toContain('W20');
  expect(blocked([...entries, ...rows(await rivalOf(idOf(rb)), bob)])).toBe(before);
  const short = sealedBy(ra).filter((x) => x.userId !== bob.user.userId);
  const o = { payload: epochOf(2, short), counters: t1.counters };
  const invalid = await write(alice, 2, kPub, headOf(t1), o);
  const rival = await rivalOf(idOf(invalid));
  expect(blocked([...base(), ...rows(invalid, alice), ...rows(rival, bob)], true)).toContain('W19');
});

it('has the joiner supersede a transition on a dropped parent despite a rival under its id', async () => {
  const join = { adds: [member(dave, 'from-join')] };
  const adm = await W.buildTransition(alice.w, view(t1), join);
  const byBob = await W.buildTransition(bob.w, view(t1, START), join);
  const onBob = await W.buildTransition(bob.w, view(byBob), {});
  const rival = await write(alice, 9, unknownKey, headOf(adm), { recordId: idOf(onBob) });
  const entries = [...base(), ...rows(adm, alice), ...rows(byBob, bob), ...rows(onBob, bob)];
  const res = admitJoiner(inputFor(dave, [...entries, ...rows(rival, alice)]));
  const want = ['superseded:parent_not_applied', 'pending:no_key'];
  expect([of(res, onBob), of(res, rival)]).toEqual(want);
  expect(res.warnings.map((w) => w.code)).toContain('W16');
  expect(admitJoiner(inputFor(dave, base())).verdicts.size).toBe(0);
});
