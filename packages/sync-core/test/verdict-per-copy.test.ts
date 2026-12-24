import * as C from '@moneta/crypto';
import { expect, it } from 'vitest';
import { replaySpace } from '../src/sync/replay.js';
import { decideWrite, replayWithFormatHold } from '../src/sync/write-permission.js';

const SPACE = '01890a5d-ac96-774b-bcce-b30220000000';
let next = 100;
let clock = 0;
const id = () => `01890a5d-ac96-774b-bcce-b3022${String(next++).padStart(7, '0')}`;
async function person(name: string, serverName = 'a.example') {
  const user = { userId: `u_${name}`, serverName };
  const [{ uek, umk }, store, deviceId] = [C.generateUserKeys(), new C.MemoryKeyStore(), id()];
  const dskPub = C.publicKeyFromJwk(await store.generateSigningKey());
  const cert = { ...user, deviceId, dskPub, securityLevel: 'software' as const, createdAt: 1 };
  const binding = { ...user, uekPub: uek.publicKey };
  const uekBindingSig = C.signObject(C.uekBindingCodec, binding, umk.secretKey);
  const author = { ...user, umkPub: umk.publicKey, trust: 'pinned' as const };
  const certSig = C.signObject(C.deviceCertCodec, cert, umk.secretKey);
  const ctx = { cert, certSig, author, revocation: { user, devices: new Map() } };
  const recipient = { ...binding, ...author, uekBindingSig };
  return { user, uek, ctx, recipient, w: { store, deviceId, user } };
}
type P = Awaited<ReturnType<typeof person>>;
type B = { records: C.RecordEnvelope[] };
const [alice, bob, carol] = [await person('alice'), await person('bob'), await person('carol')];
const longName = await person('dora', `${'a'.repeat(300)}.example`);
const recipients = [alice, bob, carol, longName].map((p) => p.recipient);

const last = (b: B, i = -1) => b.records.at(i) as C.RecordEnvelope;
const view = (b: C.BuiltTransition, counters = b.counters): C.KeyringView => {
  const parent = C.chainLinkOf(last(b));
  return { spaceId: SPACE, seen: {}, recipients, counters, state: b.state, parent, ek: b.ek };
};
const START: C.Counters = { devSeq: 0, prevHash: C.GENESIS_PREV_HASH };
const after = (b: B): C.Counters => {
  const link = C.chainLinkOf(last(b));
  return { devSeq: link.devSeq, prevHash: C.recordHash(link, link.nonce, link.ciphertextHash) };
};
const add = (p: P, role: C.Role) => ({ adds: [{ ...p.user, role, history: 'all' as const }] });
const space = { spaceId: SPACE, counters: START, seen: {} };
const g = await C.buildGenesis(alice.w, space, alice.recipient);
const t1 = await C.buildTransition(alice.w, view(g), add(bob, 'member'));
const adm = await C.buildTransition(alice.w, view(t1), add(carol, 'member'));

// A record written by hand: what a lying, lagging or unauthorised device can sign.
async function rec(
  p: P,
  on: C.BuiltTransition,
  c: C.Counters,
  payload: unknown,
  extra: Partial<{ head: B; recordId: string; epoch: number; key: Uint8Array }> = {},
): Promise<B> {
  const header = { spaceId: SPACE, recordId: extra.recordId ?? id(), version: 1, schemaVersion: 1 };
  const epoch = extra.epoch ?? on.state.epoch;
  const sealed = { ...header, epoch, authorDeviceId: p.w.deviceId, devSeq: c.devSeq + 1 };
  const keyringHead = C.keyringHeadOf(C.chainLinkOf(last(extra.head ?? on)));
  const inner = { payload, deleted: false, seen: {}, keyringHead };
  const withPrev = { ...sealed, prevHash: c.prevHash };
  return { records: [await C.encryptRecord(withPrev, inner, extra.key ?? on.ek, p.w.store)] };
}
// A member_list signed again with other members: what a lying inviter writes.
async function lie(change: (m: C.Member) => C.Member, on = adm) {
  const record = last(on, -2);
  const read = C.verifyRecord(record, { ...alice.ctx, canWrite: () => true, keys: [on.ek] });
  if (read.status !== 'verified') throw new Error('format');
  const { format: _f, nonce: _n, ciphertext: _c, signature: _s, ...header } = record;
  const members = [...on.state.members.values()].map(change);
  const inner = { ...read.inner, payload: { kind: 'member_list', members } };
  const forged = await C.encryptRecord(header, inner, on.ek, alice.w.store);
  return { records: on.records.map((r) => (r === record ? forged : r)) };
}

type Part = [B, P];
const rows = (...parts: Part[]) =>
  parts.flatMap(([b, p]) => b.records.map((record) => ({ seq: ++clock, record, ctx: p.ctx })));
const chain = (...bs: B[]) => rows(...bs.map((b): Part => [b, alice]));
const inputFor = (p: P, entries: C.Held[]) => ({
  ...{ spaceId: SPACE, entries, self: p.user, uekSecret: p.uek.secretKey },
  ...{ ownDevices: new Set([p.w.deviceId]), isRevokedAbove: () => false, fullResync: false },
});
const run = (p: P, entries: C.Held[]) => replaySpace(inputFor(p, entries));
const headOf = (b: B) => C.keyringHeadOf(C.chainLinkOf(last(b)));
const said = (v?: C.Verdict) => [v?.state, v?.reason].filter(Boolean).join(':');
const of = (r: { verdicts: Map<string, C.Verdict> }, b: B) => said(r.verdicts.get(headOf(b).hash));
// A copy under another record's id, which any certified device can sign.
const rival = (p: P, recordId: string, epoch: number, key = t1.ek, payload: unknown = { n: 1 }) =>
  rec(p, t1, { ...START, devSeq: 49 }, payload, { recordId, epoch, key });
const unknownKey = new Uint8Array(32).fill(7);
it('keeps W17 under a rival copy, and marks only the admitting record awaiting keys', async () => {
  const forged = await lie((m) => (m.userId === bob.user.userId ? { ...m, historyFrom: 1 } : m));
  const copy = await rival(bob, last(forged).recordId, 9, unknownKey);
  const r = run(alice, [...chain(g, t1, forged), ...rows([copy, bob])]);
  expect(r.warnings.map((w) => w.code).join()).toContain('W10,W17');
  const joiner = run(carol, chain(g, t1, adm));
  expect([joiner.verdicts.size, of(joiner, adm)]).toEqual([1, 'pending:awaiting_history_keys']);
});

it('checks the schema of the held copy, not a rival under its record_id', async () => {
  const role = { kind: 'membership', action: 'role', ...longName.user, role: 'admin' };
  const change = await rec(alice, adm, adm.counters, role);
  const seen = { [alice.w.deviceId]: after(change).devSeq };
  const next = await C.buildTransition(alice.w, { ...view(adm, after(change)), seen }, {});
  const copy = await rival(bob, last(change).recordId, 9, unknownKey);
  const r = run(alice, [...chain(g, t1, adm, change, next), ...rows([copy, bob])]);
  expect([r.status, of(r, change), of(r, copy)]).toEqual(['held', 'invalid:bad_payload', '']);
});

it('judges a W20 cause by its lost copies only, whichever is served first', async () => {
  const drop = await C.buildTransition(alice.w, view(t1, adm.counters), {});
  const onDrop = await rec(bob, adm, START, { n: 1 }, { head: drop });
  const ctx = { ...alice.ctx, canWrite: () => true, keys: [C.kPub(SPACE)] };
  const all = (C.verifyRecord(last(adm), ctx) as C.VerifiedRecord).inner.payload;
  const sealsAll = await rival(bob, last(drop).recordId, 2, C.kPub(SPACE), all);
  const first = rows([sealsAll, bob]).map((h) => ({ ...h, seq: 0 }));
  const lost = run(alice, [...first, ...chain(g, t1, adm, drop), ...rows([onDrop, bob])]);
  const w20 = lost.warnings.filter((w) => w.code === 'W20');
  expect(w20.map((w) => 'badgeOnly' in w && w.badgeOnly)).toContain(false);
  expect(w20.map((w) => 'badgeOnly' in w && w.badgeOnly)).not.toContain(true);

  const wide = await C.buildTransition(alice.w, view(t1, adm.counters), add(carol, 'member'));
  const onWide = await rec(bob, adm, START, { n: 1 }, { head: wide });
  const applied = await rival(alice, last(wide).recordId, 1);
  const served = [...chain(g, t1, adm, wide), ...rows([onWide, bob], [applied, alice])];
  expect(run(alice, served).warnings.at(-1)).toMatchObject({ code: 'W20', badgeOnly: true });
});

it('passes the verdict of the held copy to the write rules', async () => {
  const above = await rec(bob, adm, START, { n: 1 }, { epoch: 3, key: unknownKey });
  const copy = await rival(bob, last(above).recordId, 1, unknownKey);
  const entries = [...chain(g, t1, adm), ...rows([above, bob], [copy, bob])];
  const decision = decideWrite({
    ...{ spaceId: SPACE, entries, replay: replayWithFormatHold(inputFor(alice, entries)) },
    ...{ self: alice.user, deviceId: alice.w.deviceId, epoch: 2, isRevoked: () => false },
  });
  expect(decision.blocks.map((b) => b.code)).toContain('W5b');
});

it('holds the copies at the held epoch by format, leaving a lower copy its own verdict', async () => {
  const records = await Promise.all(
    (await rec(alice, adm, t1.counters, { n: 1 })).records.map(async (r) => {
      const input = C.recordSigningInput(2, C.recordAad(r), r.nonce, r.ciphertext);
      return { ...r, format: 2, signature: await alice.w.store.sign(input) };
    }),
  );
  const copy = await rival(bob, last(adm).recordId, 1);
  const entries = [...chain(g, t1), ...rows([{ records }, alice], [copy, bob], [adm, alice])];
  const r = replayWithFormatHold(inputFor(alice, entries));
  expect([r.formatHeldEpoch, of(r, adm), of(r, copy)]).toEqual([
    2,
    'pending:format_hold',
    'applied',
  ]);
});
