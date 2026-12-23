import * as C from '@moneta/crypto';
import { expect, it } from 'vitest';
import { replaySpace, type SpaceReplay, type SpaceReplayInput } from '../src/sync/replay.js';

const id = (n: number) => `01890a5d-ac96-774b-bcce-b3021${String(n).padStart(7, '0')}`;
const SPACE = id(0);
let next = 100;
let clock = 0;
async function person(name: string, serverName = 'a.example') {
  const user = { userId: `u_${name}`, serverName };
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
const longName = await person('dora', `${'a'.repeat(300)}.example`);
const recipients = [alice, bob, carol, longName].map((p) => p.recipient);

const last = (b: B, i = -1) => b.records.at(i) as C.RecordEnvelope;
const view = (b: C.BuiltTransition, counters = b.counters, state = b.state): C.KeyringView => {
  const parent = C.chainLinkOf(last(b));
  return { spaceId: SPACE, seen: {}, recipients, counters, state, parent, ek: b.ek };
};
const START: C.Counters = { devSeq: 0, prevHash: C.GENESIS_PREV_HASH };
const after = (b: B): C.Counters => {
  const link = C.chainLinkOf(last(b));
  return { devSeq: link.devSeq, prevHash: C.recordHash(link, link.nonce, link.ciphertextHash) };
};
const add = (p: P, role: C.Role, history: 'all' | 'from-join' = 'all') => ({
  adds: [{ ...p.user, role, history }],
});
const space = { spaceId: SPACE, counters: START, seen: {} };
const g = await C.buildGenesis(alice.w, space, alice.recipient);
const t1 = await C.buildTransition(alice.w, view(g), add(bob, 'member'));
const adm = await C.buildTransition(alice.w, view(t1), add(carol, 'member'));
const fj = await C.buildTransition(alice.w, view(t1), add(carol, 'member', 'from-join'));
const keys = new Map([g, t1, adm].map((b, e) => [e, { ek: b.ek, hk: b.hk }]));

// A record written by hand: what a lying, lagging or unauthorised device can sign.
async function rec(
  p: P,
  on: C.BuiltTransition,
  c: C.Counters,
  payload: unknown,
  extra: Partial<{ head: B; seen: Record<string, number>; epoch: number; key: Uint8Array }> = {},
): Promise<B> {
  const header = { spaceId: SPACE, recordId: id(next++), version: 1, schemaVersion: 1 };
  const epoch = extra.epoch ?? on.state.epoch;
  const sealed = { ...header, epoch, authorDeviceId: p.w.deviceId, devSeq: c.devSeq + 1 };
  const keyringHead = C.keyringHeadOf(C.chainLinkOf(last(extra.head ?? on)));
  const inner = { payload, deleted: false, seen: extra.seen ?? {}, keyringHead };
  const withPrev = { ...sealed, prevHash: c.prevHash };
  return { records: [await C.encryptRecord(withPrev, inner, extra.key ?? on.ek, p.w.store)] };
}
const share = async (by: P, on: C.BuiltTransition, c = on.counters) => {
  const members = new Map(on.state.members);
  members.set(C.memberKey(carol.user), { ...carol.user, role: 'member', historyFrom: 0 });
  members.set(C.memberKey(by.user), { ...by.user, role: 'admin' });
  const at = view(on, c, { epoch: on.state.epoch, members });
  return (await C.buildUpgrade(by.w, at, carol.user, keys)).share;
};
const badShare = (payload = {}) =>
  rec(alice, adm, adm.counters, {
    ...{ kind: 'key_share', ...carol.user, enc: 'A'.repeat(43), ct: 'A'.repeat(140) },
    ...payload,
  });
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
const stub = (r: C.HeldRow) => ({ ...r, stub: C.chainLinkOf(r.record), author: r.ctx.author });
const run = (p: P, entries: C.Held[], extra: Partial<SpaceReplayInput> = {}) =>
  replaySpace({
    ...{ spaceId: SPACE, entries, self: p.user, uekSecret: p.uek.secretKey },
    ...{ ownDevices: new Set([p.w.deviceId]), isRevokedAbove: () => false, fullResync: true },
    ...extra,
  });
const epochs = (r: SpaceReplay) => [...r.history.keys()].join();
const codes = (r: SpaceReplay) => r.warnings.map((w) => w.code).join();
const said = (r: SpaceReplay, b: B, i = -1) => {
  const v = r.records.get(`${last(b, i).recordId}/${String(last(b, i).version)}`);
  return [v?.state, v?.reason].filter(Boolean).join(':');
};
const shared = await share(alice, adm);

const zed = { userId: 'u_zed', serverName: 'a.example' };

it('replays genesis and linked transitions, pinning heads, with W4 from the hint only', () => {
  const r = run(alice, chain(g, t1, adm), { serverMembers: [alice.user, carol.user, zed] });
  expect([r.status, epochs(r), r.pins.size, codes(r)]).toEqual(['published', '0,1,2', 3, 'W4']);
  expect(r.warnings[0]).toMatchObject({
    unsignedUserIds: ['u_zed'],
    unlistedUserIds: ['u_bob'],
  });
  const same = [...adm.state.members.values()].map(({ userId, serverName }) => ({
    userId,
    serverName,
  }));
  expect(codes(run(alice, chain(g, t1, adm), { serverMembers: same }))).toBe('');
});

it('admits a from-join member with EK only; a fresh `all` joiner needs an admin share', async () => {
  const joined = run(carol, chain(g, t1, fj));
  expect([joined.status, epochs(joined)]).toEqual(['published', '2']);
  expect(joined.history.get(2)?.bundle).toEqual({ ek: fj.ek });
  const all = run(carol, chain(g, t1, adm, shared));
  expect([all.status, epochs(all)]).toEqual(['published', '0,1,2']);
  const nonAdmin = await share(bob, adm, START);
  const cases = [chain(g, t1, adm), [...chain(g, t1, adm), ...rows([nonAdmin, bob])]];
  cases.push(chain(g, t1, adm, await badShare({ userId: bob.user.userId })));
  for (const entries of cases) {
    const r = run(carol, entries);
    expect([r.status, epochs(r), r.pins.size, said(r, adm)]).toEqual([
      ...['pending', '', 0, 'pending:awaiting_history_keys'],
    ]);
    expect(codes(r)).toBe('W5');
  }
  expect(codes(run(carol, chain(g, t1, adm), { fullResync: false }))).toBe('');
  const bad = await badShare();
  expect(codes(run(carol, chain(g, t1, adm, bad)))).toBe('W10,W5');
  expect(codes(run(carol, chain(g, t1, fj, await badShare({ userId: bob.user.userId }))))).toBe('');
});

it('never lets a creator with a partial genesis join by a later transition', async () => {
  const bad = await lie((m) => ({ ...m, historyFrom: 0 }), g);
  for (const genesis of [chain(g).slice(1), chain(bad)]) {
    const r = run(alice, [...genesis, ...chain(t1)]);
    expect([r.status, r.history.size, said(r, t1)]).not.toContain('pending:awaiting_history_keys');
    expect([r.status, r.history.size]).toEqual(['pending', 0]);
  }
});

it('loads an upgrade share after admission, else keeps the from-join view', async () => {
  const held = new Map([g, t1, fj].map((b, e) => [e, { ek: b.ek, hk: b.hk }]));
  const up = await C.buildUpgrade(alice.w, view(fj), carol.user, held);
  const r = run(carol, chain(g, t1, fj, up.share, up.transition));
  expect([r.status, epochs(r)]).toEqual(['published', '0,1,2,3']);
  const hollow = [...chain(g).map(stub), ...chain(t1, fj, up.share, up.transition)];
  expect(epochs(run(carol, hollow))).toBe('2,3');
});

it('never applies a false member list (W10, W17)', async () => {
  const forged = await lie((m) => (m.userId === bob.user.userId ? { ...m, historyFrom: 1 } : m));
  const member = run(alice, chain(g, t1, forged));
  expect([epochs(member), codes(member)]).toEqual(['0,1', 'W10,W17']);
  const joiner = run(carol, chain(g, t1, forged, shared));
  expect([joiner.status, epochs(joiner), codes(joiner)]).toEqual(['pending', '', 'W10,W17,W5']);
  const honest = await C.buildTransition(alice.w, view(t1, adm.counters), add(carol, 'member'));
  const other = await share(alice, adm, after(honest));
  const moved = run(carol, chain(g, t1, forged, honest, other));
  expect([moved.status, moved.history.size]).toEqual(['pending', 0]);
});

it('keeps superseded, skipped and pending changes out (W9, W10, W14, W15, W16, W20, W22)', async () => {
  const rival = await C.buildTransition(alice.w, view(t1, adm.counters), {});
  const twice = run(alice, chain(g, t1, adm, rival));
  expect([said(twice, rival), codes(twice)]).toEqual(['superseded', 'W9']);
  expect(twice.warnings[0]).toMatchObject({ userId: 'u_alice' });
  const applied = new Map([[2, C.keyringHeadOf(C.chainLinkOf(last(adm)))]]);
  const byBob = { ...t1.state, members: new Map(t1.state.members) };
  byBob.members.set(C.memberKey(bob.user), { ...bob.user, role: 'admin' });
  const bobs = await C.buildTransition(bob.w, view(t1, START, byBob), {});
  const late = run(alice, [...chain(g, t1), ...rows([bobs, bob]), ...chain(adm)], { applied });
  expect([said(late, bobs), epochs(late)]).toEqual(['skipped:author_not_admin', '0,1,2']);
  const c = after(adm);
  const onLoser = await rec(bob, adm, START, { n: 1 }, { head: rival });
  const w20 = run(alice, [...chain(g, t1, adm, rival), ...rows([onLoser, bob])]);
  expect(w20.warnings.at(-1)).toMatchObject({ code: 'W20', badgeOnly: false });
  const wide = await C.buildTransition(alice.w, view(t1, adm.counters), add(carol, 'member'));
  const onWide = await rec(bob, adm, START, { n: 1 }, { head: wide });
  const kept = run(alice, [...chain(g, t1, adm, wide), ...rows([onWide, bob])]);
  expect(kept.warnings.at(-1)).toMatchObject({ code: 'W20', badgeOnly: true });
  const member = { kind: 'membership', action: 'add', ...longName.user, role: 'member' };
  const stray = await rec(alice, adm, c, member);
  expect(codes(run(alice, chain(g, t1, adm, stray)))).toBe('W14');
  const fake = await C.buildGenesis(bob.w, space, bob.recipient);
  const again = run(alice, [...chain(g, t1), ...rows([fake, bob])]);
  expect([codes(again), epochs(again)]).toEqual(['W15', '0,1']);
  const gone = await C.buildWithdrawal(alice.w, view(adm), last(adm));
  const w22 = run(alice, chain(g, t1, adm, gone));
  expect([codes(w22), epochs(w22)]).toEqual(['W22', '0,1,2']);
  const partial = run(alice, [...chain(g, t1), ...chain(adm).slice(1)]);
  expect([epochs(partial), said(partial, adm), codes(partial)]).toEqual([
    '0,1',
    'pending:incomplete',
    'W5',
  ]);
});

it('reports a lower-seq rival served late as W16 and a beaten invite as W21', async () => {
  const admin = { ...t1.state, members: new Map(t1.state.members) };
  admin.members.set(C.memberKey(bob.user), { ...bob.user, role: 'admin' });
  const promoted = await C.buildTransition(alice.w, view(g), add(bob, 'admin'));
  const rival = await C.buildTransition(bob.w, view(promoted, START), {});
  const invite = await C.buildTransition(
    alice.w,
    view(promoted),
    add(carol, 'member', 'from-join'),
  );
  const served = [...chain(g, promoted), ...rows([rival, bob]), ...chain(invite)];
  const beaten = run(carol, served);
  expect([beaten.status, codes(beaten)]).toEqual(['pending', 'W21']);
  const applied = new Map([[2, C.keyringHeadOf(C.chainLinkOf(last(invite)))]]);
  expect(codes(run(carol, served, { applied }))).toBe('W16');
});

it('applies over purged dev_seqs only with an openable floor that passes no active stub', async () => {
  const bobs = await rec(bob, t1, START, { n: 1 });
  const onTop = await rec(bob, t1, after(bobs), { n: 2 });
  const c = after(t1);
  const seen = { [bob.w.deviceId]: 2 };
  const floor = async (n: number, by = alice) =>
    rec(by, t1, by === alice ? c : START, { kind: 'checkpoint', floors: { [bob.w.deviceId]: n } });
  const later = async (cp: B) => {
    const from = view(t1, after(cp));
    return C.buildTransition(alice.w, { ...from, seen }, add(carol, 'member'));
  };
  const at = async (n: number, extra: Partial<SpaceReplayInput> = {}, by = alice) => {
    const cp = await floor(n, by);
    const stubbed = rows([onTop, bob]).map(stub);
    const from = by === alice ? cp : await rec(alice, t1, c, { n: 0 });
    const head = [...chain(g, t1), ...rows([cp, by]), ...(from === cp ? [] : chain(from))];
    return run(alice, [...head, ...stubbed, ...chain(await later(from))], extra);
  };
  const covered = await at(1);
  expect([epochs(covered), covered.floors, codes(covered)]).toEqual([
    ...['0,1,2', { [bob.w.deviceId]: 1 }, ''],
  ]);
  const passing = await at(2);
  expect([epochs(passing), passing.floors, codes(passing)]).toEqual(['0,1', {}, 'W5']);
  const revoked = await at(2, { isRevokedAbove: (d, n) => d === bob.w.deviceId && n > 2 });
  expect(epochs(revoked)).toBe('0,1,2');
  const outsider = await at(1, {}, longName);
  expect([epochs(outsider), outsider.floors]).toEqual(['0,1', {}]);
  const bare = await rec(alice, t1, c, { n: 3 });
  const none = run(alice, [
    ...chain(g, t1, bare),
    ...rows([onTop, bob]).map(stub),
    ...chain(await later(bare)),
  ]);
  expect([epochs(none), codes(none)]).toEqual(['0,1', 'W5']);
  const closed = await rec(alice, t1, c, { kind: 'checkpoint', floors: seen }, { key: adm.ek });
  const unread = run(alice, chain(g, t1, closed, await later(closed)));
  expect(unread.floors).toEqual({});
});

it('holds everything when a strict schema rejects an applied keyring record', async () => {
  const long = await C.buildTransition(alice.w, view(t1), add(longName, 'member'));
  const r = run(alice, chain(g, t1, long));
  expect([r.status, r.history.size, r.records.size, r.warnings.length, r.pins.size]).toEqual([
    ...['held', 0, 0, 0, 0],
  ]);
});

it('refuses a malformed input and an unauthenticated record', () => {
  const entries = chain(g, t1);
  expect(() => run(alice, entries, { spaceId: 'x' })).toThrow();
  expect(() =>
    run(alice, entries, { serverMembers: [{ userId: 'x', serverName: 'a' }] }),
  ).toThrow();
  const [first, ...rest] = entries as C.HeldRow[];
  const forged = { ...first!, record: { ...first!.record, signature: new Uint8Array(64) } };
  expect(() => run(alice, [forged as C.HeldRow, ...rest])).toThrow(C.RecordError);
});
