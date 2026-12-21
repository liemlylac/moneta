import { v7 as uuidv7 } from 'uuid';
import { describe, expect, it, vi } from 'vitest';
import { seal } from '../../src/v2/aead.js';
import { publicKeyFromJwk } from '../../src/v2/device-keystore.js';
import { pad, text } from '../../src/v2/encoding.js';
import { deviceCertCodec, generateUserKeys, signObject } from '../../src/v2/identity.js';
import { uekBindingCodec, type UserRef } from '../../src/v2/identity.js';
import * as K from '../../src/v2/keyring.js';
import * as W from '../../src/v2/keyring-writer.js';
import { replayFrom, replayKeyring, type Held, type HeldRow } from '../../src/v2/keyring-replay.js';
import type { AppliedEpoch, ReplayInput, ReplayResult } from '../../src/v2/keyring-replay.js';
import * as R from '../../src/v2/records.js';
import { MemoryKeyStore } from '../../src/v2/testing/memory-keystore.js';

// Lets a test reuse a record_id: it is client-chosen, so a rival can copy one.
const ids = vi.hoisted(() => ({ queue: [] as (string | undefined)[] }));
vi.mock('uuid', async (importOriginal) => {
  const real = await importOriginal<{ v7: () => string }>();
  return { ...real, v7: () => ids.queue.shift() ?? real.v7() };
});

const SPACE = '01890a5d-ac96-774b-bcce-b30200000c01';
const START: W.Counters = { devSeq: 0, prevHash: R.GENESIS_PREV_HASH };
async function person(name: string, n: number, keys = generateUserKeys()) {
  const user: UserRef = { userId: `u_${name}`, serverName: 'a.example' };
  const { uek, umk } = keys;
  const store = new MemoryKeyStore();
  const deviceId = `01890a5d-ac96-774b-bcce-b3020000000${String(n)}`;
  const dskPub = publicKeyFromJwk(await store.generateSigningKey());
  const cert = { ...user, deviceId, dskPub, securityLevel: 'software' as const, createdAt: 1 };
  const binding = { ...user, uekPub: uek.publicKey };
  const uekBindingSig = signObject(uekBindingCodec, binding, umk.secretKey);
  const trust = 'pinned' as const;
  const recipient = { ...binding, uekBindingSig, umkPub: umk.publicKey, trust };
  const author = { ...user, umkPub: umk.publicKey, trust };
  const ctx = { cert, certSig: signObject(deviceCertCodec, cert, umk.secretKey), author };
  return { user, uek, keys, ctx, recipient, w: { store, deviceId, user } };
}
type P = Awaited<ReturnType<typeof person>>;
type B = { records: R.RecordEnvelope[] };
const people = await Promise.all('alice bob carol dave'.split(' ').map((n, i) => person(n, i + 1)));
const [alice, bob, carol, dave] = people as [P, P, P, P];
const alice2 = await person('alice', 5, alice.keys);
const recipients = people.map((p) => p.recipient);

let clock = 0;
const rows = (b: B, p: P, from?: number): HeldRow[] => {
  if (from !== undefined) clock = from - 1;
  return b.records.map((record) => ({ seq: ++clock, record, ctx: p.ctx }));
};
const stub = ({ seq, record, ctx }: HeldRow): Held => {
  const { userId, serverName } = ctx.author;
  return { seq, stub: R.chainLinkOf(record), author: { userId, serverName } };
};
const view = (b: W.BuiltTransition, counters = b.counters): W.KeyringView => {
  const parent = R.chainLinkOf(b.records.at(-1) as R.RecordEnvelope);
  return { spaceId: SPACE, seen: {}, recipients, counters, state: b.state, parent, ek: b.ek };
};
type Over = { header?: Partial<R.RecordHeader>; deleted?: boolean };
type Spec = [
  epoch: number,
  key: Uint8Array,
  head: R.KeyringHead | null,
  payload?: unknown,
  o?: Over,
];
const write = async (p: P, c: W.Counters, ...[epoch, key, head, payload = { n: 1 }, o]: Spec) => {
  const h = { spaceId: SPACE, recordId: uuidv7(), epoch, schemaVersion: 1, version: 1 };
  const own = { authorDeviceId: p.w.deviceId, devSeq: c.devSeq + 1, prevHash: c.prevHash };
  const header = { ...h, ...own, ...o?.header };
  const inner = { payload, deleted: o?.deleted ?? false, seen: {}, keyringHead: head };
  const record = await R.encryptRecord(header, inner, key, p.w.store);
  const link = R.chainLinkOf(record);
  const prevHash = R.recordHash(link, link.nonce, link.ciphertextHash);
  return { records: [record], counters: { devSeq: link.devSeq, prevHash } };
};
const headOf = (b: B) => R.keyringHeadOf(R.chainLinkOf(b.records.at(-1) as R.RecordEnvelope));
const add = (p: P, role: K.Role, history: W.Add['history']) => ({ ...p.user, role, history });

const space = { spaceId: SPACE, counters: START, seen: {} };
const g = await W.buildGenesis(alice.w, space, alice.recipient);
const bobCarol = { adds: [add(bob, 'admin', 'all'), add(carol, 'member', 'from-join')] };
const t1 = await W.buildTransition(alice.w, view(g), bobCarol);
const v1 = view(t1);
const bobV1 = view(t1, START);
const ra = await W.buildTransition(alice.w, v1, {});
const rb = await W.buildTransition(bob.w, bobV1, {});
const bobRemovesCarol = await W.buildTransition(bob.w, bobV1, { removes: [carol.user] });
const promoted = { ...carol.user, role: 'admin' as const };
const carolAdmin = new Map(t1.state.members).set(K.memberKey(carol.user), promoted);
const carolView = { ...view(t1, START), state: { epoch: 1, members: carolAdmin } };
const addDave = { adds: [add(dave, 'member', 'all')] };
const carolAddsDave = await W.buildTransition(carol.w, carolView, addDave);

const base = () => [...rows(g, alice, 1), ...rows(t1, alice)];
const held = (...parts: [B, P][]) => [...base(), ...parts.flatMap(([b, p]) => rows(b, p))];
function replay(entries: Held[], p = alice, extra: Partial<ReplayInput> = {}): ReplayResult {
  const knownKeys = new Map([[0, { ek: g.ek, hk: g.hk }]]);
  const own = { ownDevices: new Set([p.w.deviceId]), uekSecret: p.uek.secretKey, knownKeys };
  const io = { isRevokedAbove: () => false, fullResync: false, ...own, ...extra };
  return replayKeyring({ spaceId: SPACE, entries, self: p.user, ...io });
}
const idOf = (b: B, i = -1) => (b.records.at(i) as R.RecordEnvelope).recordId;
const verdict = (res: ReplayResult, b: B, i = -1, v = 1) =>
  res.records.get(`${idOf(b, i)}/${String(v)}`);
const states = (res: ReplayResult, ...bs: B[]) => bs.map((b) => verdict(res, b)?.state).join(' ');
const codes = (res: ReplayResult) => res.warnings.map((w) => w.code).join(' ');
const tip = (res: ReplayResult) => res.chain.at(-1)?.record.recordId;
const tipHead = (res: ReplayResult, i = -1) => {
  const link = res.chain.at(i)?.record;
  return link && R.keyringHeadOf(link);
};
const kPub = K.kPub(SPACE);
// The same header signed again over another inner: what a device that misbehaves can write.
async function reseal(b: B, p: P, key: Uint8Array, change: Partial<R.RecordInner>, i = -1) {
  const record = b.records.at(i) as R.RecordEnvelope;
  const opened = R.verifyRecord(record, { ...p.ctx, canWrite: () => true, keys: [key] });
  if (opened.status !== 'verified') throw new Error('newer format');
  const { format: _f, nonce: _n, ciphertext: _c, signature: _s, ...header } = record;
  const resealed = await R.encryptRecord(header, { ...opened.inner, ...change }, key, p.w.store);
  return { records: b.records.map((r) => (r === record ? resealed : r)) };
}

describe('replayKeyring: linear chain and replayFrom', async () => {
  const t2 = await W.buildTransition(alice.w, v1, { removes: [bob.user] });
  const t3 = await W.buildTransition(alice.w, view(t2), {});
  const r4a = await W.buildTransition(alice.w, view(t3), {});
  const r4b = await W.buildTransition(alice2.w, view(t3, START), {});
  const entries = held([t2, alice], [t3, alice], [r4a, alice], [r4b, alice2]);
  const linear = [g, t1, t2, t3, r4a];

  it('replays genesis → add → remove → rotation to the writer states and keys', () => {
    const res = replay(entries);
    expect(res.chain.map((c) => c.state)).toEqual(linear.map((b) => b.state));
    expect(res.chain.map((c) => c.bundle)).toEqual(linear.map(({ ek, hk }) => ({ ek, hk })));
    const notApplied = [...res.records.values()].filter((v) => v.state !== 'applied');
    expect([notApplied, codes(res)]).toEqual([[{ state: 'superseded' }], '']);
  });

  it('replayFrom a start at epoch 3 applies the epoch-4 winner as replayKeyring does', () => {
    const full = replay(entries);
    const keys = new Map(full.chain.map((c) => [c.state.epoch, c.bundle as K.Bundle]));
    const io = { spaceId: SPACE, entries, self: alice.user, uekSecret: alice.uek.secretKey };
    const none = { ownDevices: new Set<string>(), isRevokedAbove: () => false, fullResync: false };
    const input = { ...io, ...none };
    const start = { applied: full.chain[3] as AppliedEpoch, keys };
    const from = replayFrom(start, input);
    expect(from.chain.map((c) => c.record.recordId)).toEqual([idOf(t3), idOf(r4a)]);
    expect([states(from, r4a, r4b), verdict(from, g)]).toEqual(['applied superseded', undefined]);
    const at4 = replayFrom({ ...start, applied: full.chain[4] as AppliedEpoch }, input);
    expect([at4.chain.length, verdict(at4, r4b), codes(at4)]).toEqual([1, undefined, '']);
  });

  it('the removed member gets no key for the epoch that removed it', () => {
    const res = replay(entries, bob);
    expect([res.chain.length, res.chain.at(-1)?.bundle?.ek]).toEqual([2, t1.ek]);
    expect(verdict(res, t2)).toEqual({ state: 'pending', reason: 'no_key' });
  });
});

describe('replayKeyring: candidates', () => {
  it('skips a non-admin transition (W10), a stray add (W14), and W16s a child of the skipped', async () => {
    const op = { kind: 'membership', action: 'add', ...dave.user, role: 'member' };
    const stray = await write(alice, ra.counters, 1, t1.ek, headOf(t1), op);
    const child = await W.buildTransition(alice.w, view(carolAddsDave, stray.counters), {});
    const res = replay(held([carolAddsDave, carol], [ra, alice], [stray, alice], [child, alice]));
    const all = states(res, carolAddsDave, ra, stray, child);
    expect([all, codes(res)]).toEqual(['skipped applied invalid superseded', 'W14 W10 W16']);
    expect(res.chain.at(-1)?.state.members.has(K.memberKey(dave.user))).toBe(false);
  });

  it('applies the lower seq and supersedes the other and its records silently, in any order', async () => {
    const underRa = await write(carol, START, 2, ra.ek, headOf(ra));
    const entries = held([rb, bob], [ra, alice], [underRa, carol]);
    const res = replay(entries);
    const lost = states(res, ra, underRa);
    expect([tip(res), lost, codes(res)]).toEqual([idOf(rb), 'superseded superseded', '']);
    expect(tip(replay([...entries].reverse()))).toBe(idOf(rb));
  });

  it("holds for the own chain's incomplete transition, then applies it over a lower seq (W16)", async () => {
    const mine = await W.buildTransition(alice.w, v1, { removes: [carol.user] });
    const own = await write(alice, mine.counters, 2, mine.ek, headOf(mine));
    const [remove, epoch] = rows(mine, alice, 20) as [HeldRow, HeldRow];
    const lower = [...base(), ...rows(rb, bob, 10), epoch, ...rows(own, alice)];
    const waits = replay(lower);
    expect([waits.chain.length, states(waits, rb, mine), codes(waits)]).toEqual([
      2,
      'pending pending',
      '',
    ]);
    const res = replay([...lower, remove]);
    expect([tip(res), states(res, rb), codes(res)]).toEqual([idOf(mine), 'superseded', 'W16']);
  });

  it('throws on a row whose signature the caller did not verify', () => {
    const [row] = rows(ra, alice, 20) as [HeldRow];
    const forged = { ...row, record: { ...row.record, signature: new Uint8Array(64) } };
    expect(() => replay([...base(), forged])).toThrow(R.RecordError);
  });

  it('two candidates from one device raise W9', async () => {
    const ra2 = await W.buildTransition(alice.w, { ...v1, counters: ra.counters }, {});
    const res = replay(held([ra, alice], [ra2, alice]));
    expect([tip(res), states(res, ra2), codes(res)]).toEqual([idOf(ra), 'superseded', 'W9']);
  });

  it('a lower-seq rival delivered after the decision raises W16 and changes nothing', () => {
    const late = [...base(), ...rows(ra, alice, 20)];
    expect(tip(replay(late))).toBe(idOf(ra));
    const applied = new Map([[2, headOf(ra)]]);
    const res = replay([...late, ...rows(rb, bob, 10)], alice, { applied });
    expect([tip(res), states(res, rb), codes(res)]).toEqual([idOf(ra), 'superseded', 'W16']);
  });

  it('an incomplete lower-seq candidate holds the decision; W5 only after a full resync', () => {
    const [remove, epoch] = rows(bobRemovesCarol, bob, 10) as [HeldRow, HeldRow];
    const later = rows(ra, alice, 20);
    for (const missing of [[epoch], [stub(remove), epoch]]) {
      const entries = [...base(), ...missing, ...later];
      const res = replay(entries);
      const pending = states(res, bobRemovesCarol, ra);
      expect([res.chain.length, pending, codes(res)]).toEqual([2, 'pending pending', '']);
      expect(codes(replay(entries, alice, { fullResync: true }))).toBe('W5');
    }
    expect(tip(replay([...base(), remove, epoch, ...later]))).toBe(idOf(bobRemovesCarol));
  });

  it("a covered stub on top from an admin's device holds the decision; a member's does not", async () => {
    const seen = { [bob.w.deviceId]: 1, [carol.w.deviceId]: 1 };
    const rotation = await W.buildTransition(alice.w, { ...v1, seen }, {});
    const byBob = await write(bob, START, 1, t1.ek, null);
    const byCarol = await write(carol, START, 1, t1.ek, null);
    const stubs = [...rows(byBob, bob), ...rows(byCarol, carol)].map(stub);
    const held1 = states(replay([...base(), ...stubs, ...rows(rotation, alice)]), rotation);
    expect(held1).toBe('pending');
    const memberOnly = [...base(), ...rows(byBob, bob), stub(rows(byCarol, carol)[0] as HeldRow)];
    expect(tip(replay([...memberOnly, ...rows(rotation, alice)]))).toBe(idOf(rotation));
  });

  it("skips a non-admin's incomplete candidate at once and a complete invalid one (W10)", async () => {
    const noCarol = new Map(t1.state.members);
    noCarol.delete(K.memberKey(carol.user));
    const state = { epoch: 1, members: noCarol };
    const invalid = await W.buildTransition(bob.w, { ...bobV1, state }, {});
    for (const lowest of [rows(carolAddsDave, carol).slice(1), rows(invalid, bob)]) {
      const res = replay([...base(), ...lowest, ...rows(ra, alice)]);
      expect([tip(res), codes(res)]).toEqual([idOf(ra), 'W10']);
    }
    expect(verdict(replay(held([invalid, bob])), invalid)?.reason).toBe('sealed_mismatch');
  });
});

describe('replayKeyring: genesis', async () => {
  const gd = await W.buildGenesis(dave.w, space, dave.recipient);
  const g2 = await W.buildGenesis(alice2.w, space, alice.recipient);
  const t1b = await W.buildTransition(alice2.w, view(g2), {});
  const pinned = (res: ReplayResult) => res.chain[0]?.record.recordId;
  const w16 = (res: ReplayResult) =>
    res.warnings.filter((w) => w.code === 'W16').map((w) => w.recordIds);

  it('a second epoch = 0 record is ignored with W15', () => {
    const res = replay(held([gd, dave]));
    expect([pinned(res), states(res, gd), codes(res)]).toEqual([idOf(g), 'skipped', 'W15']);
  });

  it('own records on two chains raise W16; with none, the first valid genesis by seq is pinned', () => {
    const ownDevices = new Set([alice.w.deviceId, alice2.w.deviceId]);
    const forked = replay(held([g2, alice2], [t1b, alice2]), alice, { ownDevices });
    expect(w16(forked)).toContainEqual([idOf(g), idOf(g2)]);
    const daveFirst = [...rows(gd, dave, 1), ...rows(g, alice), ...rows(t1, alice)];
    expect(pinned(replay(daveFirst, dave, { ownDevices: new Set() }))).toBe(idOf(gd));
    expect(pinned(replay(daveFirst))).toBe(idOf(g));
  });

  it('a revoked own device is not counted; a named head the client lacks pins nothing', () => {
    const isRevokedAbove = (d: string) => d === alice2.w.deviceId;
    const ownDevices = new Set([alice.w.deviceId, alice2.w.deviceId]);
    const opts = { ownDevices, isRevokedAbove };
    const revoked = replay(held([g2, alice2], [t1b, alice2]), alice, opts);
    expect(w16(revoked)).toEqual([[idOf(t1b), idOf(g2)]]); // only t1b on a skipped parent, no own fork
    const knownKeys = new Map([[0, { ek: gd.ek, hk: gd.hk }]]);
    const noOwnGenesis = [...rows(gd, dave, 1), ...rows(t1, alice)];
    expect(replay(noOwnGenesis, alice, { knownKeys }).chain).toEqual([]);
  });
});

describe('replayKeyring: withdrawals, roles, leaves, key shares, W20', () => {
  const after = (b: W.Built) => ({ ...v1, counters: b.counters });
  const first = (b: B) => b.records[0] as R.RecordEnvelope;
  const v2 = (res: ReplayResult, b: B) => verdict(res, b, 0, 2)?.state;

  it('a withdrawal over a stub retires its transition; over a row it is W22 and changes nothing', async () => {
    const t = await W.buildTransition(alice.w, v1, { removes: [carol.user] });
    const wd = await W.buildWithdrawal(alice.w, after(t), first(t));
    const [remove, epoch] = rows(t, alice, 10) as [HeldRow, HeldRow];
    const overStub = [...base(), stub(remove), epoch, ...rows(wd, alice)];
    const res = replay(overStub, alice, { fullResync: true });
    const got = [res.chain.length, states(res, t), v2(res, wd), codes(res)];
    expect(got).toEqual([2, 'superseded', 'applied', '']);
    const asRows = replay([...base(), remove, epoch, ...rows(wd, alice)]);
    expect([tip(asRows), v2(asRows, wd), codes(asRows)]).toEqual([idOf(t), 'skipped', 'W22']);
  });

  it('applies a covered role change, supersedes an uncovered one; a leave changes nothing', async () => {
    const { role, transition } = await W.buildRoleChange(alice.w, v1, carol.user, 'admin');
    const covered = replay(held([role, alice], [transition, alice]));
    const result = [states(covered, role), covered.chain.at(-1)?.state];
    expect(result).toEqual(['applied', transition.state]);
    const lost = replay(held([role, alice], [rb, bob], [transition, alice]));
    const lostStates = states(lost, role, transition);
    expect([tip(lost), lostStates]).toEqual([idOf(rb), 'superseded superseded']);
    const demote = (t: P) => ({ kind: 'membership', action: 'role', ...t.user, role: 'member' });
    const byAlice = await write(alice, t1.counters, 1, t1.ek, headOf(t1), demote(bob));
    const byBob = await write(bob, START, 1, t1.ek, headOf(t1), demote(alice));
    const rc = (p: P, t: P, devSeq: number) => {
      const payload = demote(t) as K.MembershipPayload;
      return { author: p.user, authorDeviceId: p.w.deviceId, devSeq, payload };
    };
    const both = { roleChanges: [rc(alice, bob, t1.counters.devSeq + 1), rc(bob, alice, 1)] };
    const seen = { [bob.w.deviceId]: 1 };
    const rv = { ...after(byAlice), seen, covered: { ...both, keyShares: [] } };
    const rotation = await W.buildTransition(alice.w, rv, {});
    const crossed = replay(held([byAlice, alice], [byBob, bob], [rotation, alice]));
    const crossedStates = states(crossed, byAlice, byBob, rotation);
    expect([crossedStates, crossed.skippedRoleChanges.length]).toEqual([
      'applied skipped applied',
      1,
    ]);
    const leave = await W.buildLeave(carol.w, { ...v1, counters: START });
    const left = replay(held([leave, carol], [ra, alice]));
    expect([states(left, leave), left.chain.at(-1)?.state]).toEqual(['applied', ra.state]);
    const op = { kind: 'membership', action: 'remove', ...carol.user, role: 'admin' };
    const badLeave = await write(carol, START, 1, t1.ek, headOf(t1), op);
    expect(codes(replay(held([badLeave, carol])))).toBe('W14');
  });

  it('a covered non-admin key_share is W10, historyFrom stays; a withdrawn role stub adds nothing', async () => {
    const share = { kind: 'key_share', ...carol.user, enc: 'A'.repeat(43), ct: 'A'.repeat(140) };
    const ks = await write(carol, START, 1, t1.ek, headOf(t1), share);
    const seen = { [carol.w.deviceId]: 1 };
    const rotation = await W.buildTransition(alice.w, { ...v1, seen }, {});
    const res = replay(held([ks, carol], [rotation, alice]));
    expect([states(res, ks), tip(res), codes(res)]).toEqual(['invalid', idOf(rotation), 'W10']);
    expect(res.chain.at(-1)?.state.members.get(K.memberKey(carol.user))?.historyFrom).toBe(1);

    const { role } = await W.buildRoleChange(alice.w, v1, carol.user, 'admin');
    const wd = await W.buildWithdrawal(alice.w, after(role), first(role));
    const plain = await W.buildTransition(alice.w, after(wd), {});
    const roleStub = stub(rows(role, alice)[0] as HeldRow);
    const out = replay([...base(), roleStub, ...rows(wd, alice), ...rows(plain, alice)]);
    expect([tip(out), out.chain.at(-1)?.state]).toEqual([idOf(plain), plain.state]);
  });

  it('a record naming a superseded epoch record is superseded (W20); one naming a pending waits', async () => {
    const onLoser = await write(carol, START, 2, ra.ek, headOf(rb));
    const res = replay(held([ra, alice], [rb, bob], [onLoser, carol]));
    const deviceIds = [carol.w.deviceId, bob.w.deviceId];
    const w20 = { code: 'W20', deviceIds, recordIds: [idOf(onLoser), idOf(rb)] };
    expect([states(res, onLoser), res.warnings]).toEqual(['superseded', [w20]]);
    const onPending = await write(carol, START, 1, t1.ek, headOf(bobRemovesCarol));
    const waits = [...base(), ...rows(bobRemovesCarol, bob).slice(1), ...rows(onPending, carol)];
    expect(states(replay(waits), onPending)).toBe('pending');
  });
});

describe('replayKeyring: picks are whole keyring heads, never a record_id', async () => {
  const removeBob = await W.buildTransition(alice.w, v1, { removes: [bob.user] });
  ids.queue = [idOf(removeBob)];
  const rival = await W.buildTransition(bob.w, bobV1, {}); // same record_id, other record
  const lower = [...base(), ...rows(rival, bob, 10), ...rows(removeBob, alice, 20)];
  const bobIn = (res: ReplayResult) => res.chain.at(-1)?.state.members.has(K.memberKey(bob.user));

  it('an earlier-run pick holds against a lower-seq rival that copies its record_id (W16)', () => {
    expect([rival.records.length, idOf(rival)]).toEqual([1, idOf(removeBob)]);
    const res = replay(lower, carol, { applied: new Map([[2, headOf(removeBob)]]) });
    expect([tipHead(res), bobIn(res), codes(res)]).toEqual([headOf(removeBob), false, 'W16']);
  });

  it('an own-chain pick holds against that rival; the own checkpoint stays applied', async () => {
    const mine = await write(carol, START, 2, removeBob.ek, headOf(removeBob));
    const res = replay([...lower, ...rows(mine, carol)], carol);
    const got = [tipHead(res), bobIn(res), states(res, mine), codes(res)];
    expect(got).toEqual([headOf(removeBob), false, 'applied', 'W16']);
  });

  it('the own genesis is pinned by head, not by a lower-seq genesis that copies its record_id', async () => {
    ids.queue = [...Array<undefined>(g.records.length - 1), idOf(g)];
    const copy = await W.buildGenesis(alice2.w, space, alice.recipient);
    const res = replay([...rows(copy, alice2, 1), ...rows(g, alice), ...rows(t1, alice)]);
    expect([idOf(copy), tipHead(res, 0), codes(res)]).toEqual([idOf(g), headOf(g), 'W15']);
  });
});

describe('replayKeyring: every check has a failure path', () => {
  const member = (t: P, action: string, role: K.Role, more = {}) => ({
    ...{ kind: 'membership', action, ...t.user, role, ...more },
  });
  const rejected = (res: ReplayResult, b: B, i = -1, v = 1) => [verdict(res, b, i, v), codes(res)];

  it('W14s a role change by a member, a leave for someone else or with historyFrom; W10s one under HK', async () => {
    const cases: [unknown, Uint8Array, string][] = [
      [member(carol, 'role', 'admin'), t1.ek, 'W14'],
      [member(bob, 'remove', 'member'), t1.ek, 'W14'],
      [member(carol, 'remove', 'member', { historyFrom: 1 }), t1.ek, 'W14'],
      [member(carol, 'remove', 'member'), t1.hk, 'W10'],
    ];
    for (const [payload, key, code] of cases) {
      const b = await write(carol, START, 1, key, headOf(t1), payload);
      expect(rejected(replay(held([b, carol])), b)).toEqual([
        { state: 'invalid', reason: code },
        code,
      ]);
    }
  });

  it('W10s a non-epoch payload under K_pub', async () => {
    const b = await write(
      alice,
      t1.counters,
      1,
      kPub,
      headOf(t1),
      member(carol, 'remove', 'member'),
    );
    const bad = { state: 'invalid', reason: 'bad_payload' };
    expect(rejected(replay(held([b, alice])), b)).toEqual([bad, 'W10']);
  });

  it('a version 2 over a stub retires it only when deleted and from the same device', async () => {
    const t = await W.buildTransition(alice.w, v1, { removes: [carol.user] });
    const [remove, epoch] = rows(t, alice, 10) as [HeldRow, HeldRow];
    const over = { recordId: remove.record.recordId, version: 2 };
    const byBob = await write(bob, START, 1, t1.ek, headOf(t1), null, {
      header: over,
      deleted: true,
    });
    const kept = await write(alice, t.counters, 1, t1.ek, headOf(t1), { n: 2 }, { header: over });
    for (const [b, p] of [
      [byBob, bob],
      [kept, alice],
    ] as const) {
      const res = replay([...base(), stub(remove), epoch, ...rows(b, p)]);
      expect(verdict(res, t)).toEqual({ state: 'pending', reason: 'incomplete' });
    }
  });

  it('skips a deleted epoch record, a deleted batch record and a batch record of another kind', async () => {
    const deleted = await reseal(ra, alice, kPub, { deleted: true });
    expect(rejected(replay(held([deleted, alice])), ra)).toEqual([
      { state: 'skipped', reason: 'not_in_transition' },
      'W10',
    ]);
    const ek = bobRemovesCarol.ek;
    const changes: [Partial<R.RecordInner>, string][] = [
      [{ deleted: true }, 'not_in_transition'],
      [{ payload: { n: 1 } }, 'bad_payload'],
      [
        { payload: { kind: 'key_share', ...carol.user, enc: 'A'.repeat(43), ct: 'A'.repeat(140) } },
        'bad_payload',
      ],
    ];
    for (const [change, reason] of changes) {
      const b = await reseal(bobRemovesCarol, bob, ek, change, 0);
      expect(rejected(replay(held([b, bob])), b)).toEqual([{ state: 'skipped', reason }, 'W10']);
    }
  });

  it("a gap in the author's own dev_seq or in another device's seen keeps a transition pending", async () => {
    const withheld = await write(alice, t1.counters, 1, t1.ek, headOf(t1));
    const afterGap = await W.buildTransition(alice.w, { ...v1, counters: withheld.counters }, {});
    const gap = await reseal(afterGap, alice, kPub, { seen: {} });
    const unheld = await W.buildTransition(alice.w, { ...v1, seen: { [carol.w.deviceId]: 1 } }, {});
    for (const b of [gap, unheld]) {
      const res = replay(held([b, alice]));
      expect([verdict(res, b), res.chain.length]).toEqual([
        { state: 'pending', reason: 'incomplete' },
        2,
      ]);
    }
  });

  it('a withdrawn candidate does not count towards W9', async () => {
    const t = await W.buildTransition(alice.w, v1, { removes: [carol.user] });
    const wd = await W.buildWithdrawal(
      alice.w,
      { ...v1, counters: t.counters },
      t.records[0] as R.RecordEnvelope,
    );
    const next = await W.buildTransition(alice.w, { ...v1, counters: wd.counters }, {});
    const [remove, epoch] = rows(t, alice, 10) as [HeldRow, HeldRow];
    const res = replay([...base(), stub(remove), epoch, ...rows(wd, alice), ...rows(next, alice)]);
    expect([tip(res), states(res, t), codes(res)]).toEqual([idOf(next), 'superseded', '']);
  });

  it('an own record naming an epoch record whose parent is not below it pins nothing', async () => {
    const sideways = await reseal(ra, alice, kPub, { keyringHead: headOf(rb) });
    const mine = await write(alice, ra.counters, 2, ra.ek, headOf(sideways));
    expect(replay(held([sideways, alice], [rb, bob], [mine, alice])).chain).toEqual([]);
  });

  it('W10s an epoch record with no parent above 0 or naming an applied record of another epoch', async () => {
    const cases: [R.KeyringHead | null, string][] = [
      [null, 'keyring_head_mismatch'],
      [headOf(g), 'epoch_mismatch'],
    ];
    for (const [keyringHead, reason] of cases) {
      const b = await reseal(ra, alice, kPub, { keyringHead });
      expect(rejected(replay(held([b, alice])), b)).toEqual([{ state: 'skipped', reason }, 'W10']);
    }
  });

  it('W10s a later version that turns an ordinary record into a keyring record', async () => {
    const plain = await write(carol, START, 1, t1.ek, headOf(t1));
    const header = { recordId: idOf(plain), version: 2 };
    const leave = member(carol, 'remove', 'member');
    const v2 = await write(carol, plain.counters, 1, t1.ek, headOf(t1), leave, { header });
    const res = replay(held([plain, carol], [v2, carol]));
    expect(rejected(res, v2, -1, 2)).toEqual([{ state: 'invalid', reason: 'W10' }, 'W10']);
  });

  it('withdrawals over a row: another device, a non-deletion or a version 3 are W10', async () => {
    const { role } = await W.buildRoleChange(alice.w, v1, carol.user, 'admin');
    const at = (version: number, deleted: boolean) => ({
      header: { recordId: idOf(role), version },
      deleted,
    });
    const cases: [P, W.Counters, Over][] = [
      [bob, START, at(2, true)],
      [alice, role.counters, at(2, false)],
      [alice, role.counters, at(3, true)],
    ];
    for (const [p, c, over] of cases) {
      const b = await write(p, c, 1, t1.ek, headOf(t1), null, over);
      const v = over.header?.version;
      const res = replay(held([role, alice], [b, p]));
      expect(rejected(res, b, -1, v)).toEqual([{ state: 'invalid', reason: 'W10' }, 'W10']);
    }
  });

  it('a record no held key opens is invalid where the client holds HK, garbled is invalid, newer waits', async () => {
    const junk = await write(carol, START, 1, new Uint8Array(32).fill(7), headOf(t1));
    const opaque = { state: 'invalid', reason: 'bad_ciphertext' };
    expect(verdict(replay(held([junk, carol])), junk)).toEqual(opaque);

    const plain = await write(carol, START, 1, t1.ek, headOf(t1));
    const record = plain.records[0] as R.RecordEnvelope;
    const aad = R.recordAad(record);
    const { nonce, ciphertext } = seal(t1.ek, pad(text('not json')), aad);
    const sign = (format: number, n: Uint8Array, c: Uint8Array) =>
      carol.w.store.sign(R.recordSigningInput(format, aad, n, c));
    const garbled = { ...record, nonce, ciphertext, signature: await sign(1, nonce, ciphertext) };
    const newer = {
      ...record,
      format: 2,
      signature: await sign(2, record.nonce, record.ciphertext),
    };
    const got = [garbled, newer].map((r) =>
      verdict(replay(held([{ records: [r] }, carol])), plain),
    );
    expect(got).toEqual([
      { state: 'invalid', reason: 'bad_payload' },
      { state: 'pending', reason: 'newer_format' },
    ]);
  });

  it('an incomplete first genesis holds the pin; a later valid genesis is not taken', async () => {
    const gd = await W.buildGenesis(dave.w, space, dave.recipient);
    const [first, ...rest] = rows(g, alice, 1) as [HeldRow, ...HeldRow[]];
    const res = replay([stub(first), ...rest, ...rows(gd, dave)], dave, { ownDevices: new Set() });
    expect([res.chain, verdict(res, g)]).toEqual([[], { state: 'pending', reason: 'incomplete' }]);
  });
});
