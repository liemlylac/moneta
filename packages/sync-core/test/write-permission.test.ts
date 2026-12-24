import * as C from '@moneta/crypto';
import { describe, expect, it, vi } from 'vitest';
import type { SpaceReplayInput } from '../src/sync/replay.js';
import { decideWrite, replayWithFormatHold, writeIfAllowed } from '../src/sync/write-permission.js';
import type { DecideWriteInput, WriteDecision } from '../src/sync/write-permission.js';

const id = (n: number) => `01890a5d-ac96-774b-bcce-b3023${String(n).padStart(7, '0')}`;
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
const mallory = await person('mallory');
const longName = await person('dora', `${'a'.repeat(300)}.example`);
const recipients = [alice, bob, carol, mallory, longName].map((p) => p.recipient);

const last = (b: B) => b.records.at(-1) as C.RecordEnvelope;
const headOf = (b: B) => C.keyringHeadOf(C.chainLinkOf(last(b)));
const view = (b: C.BuiltTransition, counters = b.counters, state = b.state): C.KeyringView => {
  const parent = C.chainLinkOf(last(b));
  return { spaceId: SPACE, seen: {}, recipients, counters, state, parent, ek: b.ek };
};
const START: C.Counters = { devSeq: 0, prevHash: C.GENESIS_PREV_HASH };
const after = (b: B): C.Counters => {
  const link = C.chainLinkOf(last(b));
  return { devSeq: link.devSeq, prevHash: C.recordHash(link, link.nonce, link.ciphertextHash) };
};
const add = (p: P, role: C.Role = 'member', history: 'all' | 'from-join' = 'all') => ({
  ...p.user,
  role,
  history,
});
const space = { spaceId: SPACE, counters: START, seen: {} };
const g = await C.buildGenesis(alice.w, space, alice.recipient);
const t1 = await C.buildTransition(alice.w, view(g), {
  adds: [add(bob, 'admin'), add(carol), add(mallory)],
});
const c1 = t1.counters;
const ra = await C.buildTransition(alice.w, view(t1), {});
const gone = await C.buildTransition(alice.w, view(t1), { removes: [mallory.user] });
const back = await C.buildTransition(alice.w, view(gone), { adds: [add(mallory)] });
const bobDrops = await C.buildTransition(bob.w, view(t1, START), { removes: [mallory.user] });

type Over = {
  header?: Partial<C.RecordHeader>;
  key?: Uint8Array;
  head?: C.KeyringHead;
  payload?: unknown;
  deleted?: boolean;
  seen?: Record<string, number>;
};
// A record written by hand: what a lagging, lying or newer device can sign.
async function rec(p: P, c: C.Counters, epoch: number, o: Over = {}): Promise<B> {
  const header = { spaceId: SPACE, recordId: id(next++), version: 1, schemaVersion: 1, epoch };
  const own = { authorDeviceId: p.w.deviceId, devSeq: c.devSeq + 1, prevHash: c.prevHash };
  const inner = {
    payload: o.payload ?? (o.deleted ? null : { n: 1 }),
    deleted: o.deleted ?? false,
    seen: o.seen ?? {},
    keyringHead: o.head ?? headOf(t1),
  };
  const full = { ...header, ...own, ...o.header };
  return { records: [await C.encryptRecord(full, inner, o.key ?? t1.ek, p.w.store)] };
}
// The same record as a newer app would sign it.
async function newer(p: P, b: B): Promise<B> {
  const records = await Promise.all(
    b.records.map(async (r) => {
      const input = C.recordSigningInput(2, C.recordAad(r), r.nonce, r.ciphertext);
      return { ...r, format: 2, signature: await p.w.store.sign(input) };
    }),
  );
  return { records };
}

const rows = (b: B, p: P = alice): C.HeldRow[] =>
  b.records.map((record) => ({ seq: ++clock, record, ctx: p.ctx }));
const stub = (r: C.HeldRow): C.Held => ({
  seq: r.seq,
  stub: C.stubOf(r.record),
  author: r.ctx.author,
});
const base = (): C.Held[] => [...rows(g), ...rows(t1)];

const knownKeys = new Map([[0, { ek: g.ek, hk: g.hk }]]);
type Extra = Partial<DecideWriteInput> & { replayed?: Partial<SpaceReplayInput> };
function input(entries: C.Held[], extra: Extra = {}, p: P = carol): DecideWriteInput {
  const { replayed, ...rest } = extra;
  const replay = replayWithFormatHold({
    ...{ spaceId: SPACE, entries, self: p.user, uekSecret: p.uek.secretKey },
    ...{ ownDevices: new Set([p.w.deviceId]), isRevokedAbove: () => false, fullResync: false },
    knownKeys,
    ...replayed,
  });
  const epoch = [...replay.history.keys()].at(-1) ?? 0;
  const own = { spaceId: SPACE, entries, replay, self: p.user, deviceId: p.w.deviceId };
  return { ...own, epoch, knownKeys, isRevoked: () => false, ...rest };
}
const who = new Map(
  Object.entries({ alice, bob, carol, mallory }).map(([name, p]) => [p.w.deviceId, name]),
);
const brief = (list: WriteDecision['blocks' | 'badges']) =>
  list
    .map((b) => `${b.code}:${b.deviceIds.map((d) => who.get(d)).join(',')}`)
    .sort()
    .join(' ');
const blocks = (entries: C.Held[], extra?: Extra, p?: P) =>
  brief(decideWrite(input(entries, extra, p)).blocks);
const badges = (entries: C.Held[], extra?: Extra, p?: P) =>
  brief(decideWrite(input(entries, extra, p)).badges);

const zed = { userId: 'u_zed', serverName: 'a.example' };

describe('decideWrite: writer and epoch', () => {
  it('allows a member at the applied epoch, naming every reason it refuses otherwise', () => {
    const entries = base();
    expect(decideWrite(input(entries))).toEqual({ allowed: true, blocks: [], badges: [] });
    expect(blocks(entries, { epoch: 0 })).toBe('stale_epoch:');
    expect(blocks(entries, { epoch: 2 })).toBe('future_epoch:');
    expect(blocks(entries, { isRevoked: (d) => d === carol.w.deviceId })).toBe('device_revoked:');
    expect(blocks(entries, { self: zed })).toBe('not_member:');
    expect(blocks(entries, { removingUsers: [mallory.user] })).toBe('not_room_admin:');
    expect(blocks(entries, { removingUsers: [mallory.user] }, bob)).toBe('');
  });

  it('never counts a directory hint as membership', () => {
    const hinted = { self: zed, replayed: { serverMembers: [zed] } };
    expect(blocks(base(), hinted)).toBe('not_member:');
  });

  it('refuses without an applied state or a key, naming the replay causes', async () => {
    expect(decideWrite(input([]))).toMatchObject({ allowed: false });
    expect(blocks([])).toBe('no_applied_state:');
    const entries = base();
    const long = await C.buildTransition(alice.w, view(t1), { adds: [add(longName)] });
    expect(blocks([...entries, ...rows(long)], {}, alice)).toBe('replay_held:alice');
    const ready = input(entries);
    const tip = ready.replay.history.get(1) as C.AppliedEpoch;
    const { bundle: _bundle, ...keyless } = tip;
    ready.replay.history.set(1, keyless);
    expect(brief(decideWrite(ready).blocks)).toBe('no_epoch_key:');
  });

  it('passes a W10 on only for a held replay', () => {
    const ready = input([]);
    const ids = { spaceId: SPACE, deviceIds: [alice.w.deviceId], recordIds: [id(1)] };
    ready.replay.warnings.push({ code: 'W10', ...ids });
    expect(brief(decideWrite(ready).blocks)).toBe('no_applied_state:');
  });

  it('throws on malformed input instead of deciding', () => {
    const ready = input(base());
    for (const bad of [{ spaceId: 'x' }, { epoch: 0.5 }, { deviceId: '' }, { recordId: 'r' }])
      expect(() => decideWrite({ ...ready, ...bad })).toThrow();
  });
});

describe('decideWrite: W5b and its exits', async () => {
  const bogus = { recordId: id(9), version: 1, hash: 'A'.repeat(43) };
  const lie = await rec(mallory, START, 1, { head: bogus });

  it('blocks a member record naming an unheld head, except a room admin removing its user', () => {
    const entries = [...base(), ...rows(lie, mallory)];
    expect(blocks(entries)).toBe('W5b:mallory');
    const removing = { removingUsers: [mallory.user] };
    expect(blocks(entries, removing, bob)).toBe('');
    expect(blocks(entries, removing)).toBe('W5b:mallory not_room_admin:');
    expect(blocks(entries, { isRevoked: (d) => d === mallory.w.deviceId })).toBe('W5b:mallory');
  });

  it('turns into a badge once the author is removed, and blocks again on re-addition', () => {
    const removed = [...base(), ...rows(lie, mallory), ...rows(gone)];
    expect([blocks(removed), badges(removed)]).toEqual(['', 'W5b:mallory']);
    expect(blocks([...removed, ...rows(back)])).toBe('W5b:mallory');
  });

  it('waits on a pending transition, and keeps the admin carve-outs', async () => {
    const epochOnly = rows(gone).slice(1);
    const naming = await rec(bob, START, 1, { head: headOf(gone) });
    expect(blocks([...base(), ...epochOnly, ...rows(naming, bob)])).toBe('W5b:alice W5b:bob');
    const removing = { removingUsers: [alice.user] };
    expect(blocks([...base(), ...epochOnly], removing, bob)).toBe('W5b:alice');
    const above = await rec(alice, c1, 2, { key: ra.ek });
    expect(blocks([...base(), stub(rows(above)[0] as C.HeldRow)], removing, bob)).toBe('W5b:alice');
  });
});

describe('decideWrite: W16, W19, W20, W21', () => {
  const read = C.verifyRecord(last(ra), {
    ...alice.ctx,
    canWrite: () => true,
    keys: [C.kPub(SPACE)],
  });
  const { sealed } = (read as { inner: C.RecordInner }).inner.payload as C.EpochPayload;
  const like = (epoch: number, head: C.KeyringHead, seen = {}) => ({
    ...{ key: C.kPub(SPACE), head, seen },
    payload: { kind: 'epoch', epoch, sealed: sealed.filter((s) => s.userId !== bob.user.userId) },
  });

  it('passes a replay W21 on as a block while a state is applied', () => {
    const ready = input(base());
    const ids = { spaceId: SPACE, deviceIds: [bob.w.deviceId], recordIds: [last(t1).recordId] };
    ready.replay.warnings.push({ code: 'W21', ...ids });
    expect(brief(decideWrite(ready).blocks)).toBe('W21:bob');
  });

  it('W20 blocks while the named branch drops a member, then is a badge', async () => {
    const naming = await rec(bob, bobDrops.counters, 1, { head: headOf(bobDrops) });
    const race = [...base(), ...rows(ra), ...rows(bobDrops, bob), ...rows(naming, bob)];
    expect(blocks(race)).toBe('W20:bob');
    const revoked = { isRevoked: (d: string) => d === bob.w.deviceId };
    expect([blocks(race, revoked), badges(race, revoked)]).toEqual(['', 'W20:bob']);
  });

  it('W16 and W19 block for an admin transition over a skipped, invalid one', async () => {
    const invalid = await rec(alice, c1, 2, like(2, headOf(t1)));
    const child = await rec(alice, after(invalid), 3, like(3, headOf(invalid)));
    const entries = [...base(), ...rows(invalid), ...rows(child)];
    expect(blocks(entries)).toBe('W16:alice W19:alice');
    const tip = [...base(), ...rows(invalid)];
    expect([blocks(tip), blocks(tip, { heldW12: true })]).toEqual(['', 'W19:alice']);
  });

  it('W16 and W21 still name their cause when nothing is applied', async () => {
    const promoted = await C.buildTransition(alice.w, view(g), { adds: [add(bob, 'admin')] });
    const rival = await C.buildTransition(bob.w, view(promoted, START), {});
    const invite = await C.buildTransition(alice.w, view(promoted), {
      adds: [add(carol, 'member', 'from-join')],
    });
    const served = [...rows(g), ...rows(promoted), ...rows(rival, bob), ...rows(invite)];
    const replayed = { knownKeys: new Map(), fullResync: true };
    expect(blocks(served, { replayed })).toBe('W21:alice,bob no_applied_state:');
    const applied = new Map([[2, headOf(invite)]]);
    expect(blocks(served, { replayed: { ...replayed, applied } })).toBe('W16:bob,alice');
    const dropped = { replayed: { applied: new Map([[2, headOf(gone)]]) } };
    expect(blocks([...base(), ...rows(ra)], dropped)).toBe('W16:alice no_applied_state:');
  });

  it('opens older records with the known keys the applied chain lacks', async () => {
    const bogus = { recordId: id(9), version: 1, hash: 'A'.repeat(43) };
    const lie = await rec(mallory, START, 1, { head: bogus });
    const ready = input([...base(), ...rows(lie, mallory), ...rows(ra)]);
    ready.replay.history.delete(0);
    ready.replay.history.delete(1);
    const older = { ...ready, knownKeys: new Map([[1, { ek: t1.ek }]]) };
    expect(brief(decideWrite(older).blocks)).toBe('W5b:mallory');
    const without = { ...ready, knownKeys: new Map() };
    expect(brief(decideWrite(without).blocks)).toBe('');
  });

  it('asks for the same purge floors, so a covered purged dev_seq does not hide W19', async () => {
    const purged = await rec(bob, START, 1, {});
    const kept = await rec(bob, after(purged), 1, {});
    const floors = { [bob.w.deviceId]: 1 };
    const cp = await rec(alice, c1, 1, { payload: { kind: 'checkpoint', floors } });
    const view1 = { ...view(t1, after(cp)), seen: { [bob.w.deviceId]: 2 } };
    const moved = await C.buildTransition(alice.w, view1, {});
    const entries = [...base(), ...rows(cp), ...rows(kept, bob), ...rows(moved)];
    const decided = input(entries);
    expect([decided.replay.floors, decided.epoch]).toEqual([floors, 2]);
    expect(decideWrite(decided)).toEqual({ allowed: true, blocks: [], badges: [] });

    // W19 asks for a complete transition: complete only with the replay's floors.
    const skipped = await rec(alice, after(moved), 4, like(4, headOf(moved), view1.seen));
    const child = await rec(alice, after(skipped), 5, like(5, headOf(skipped)));
    const forked = input([...entries, ...rows(skipped), ...rows(child)]);
    expect(brief(decideWrite(forked).blocks)).toBe('W16:alice W19:alice');
    const unfloored = { ...forked, replay: { ...forked.replay, floors: {} } };
    expect(brief(decideWrite(unfloored).blocks)).toBe('W16:alice');
  });
});

describe('decideWrite: W23', async () => {
  const above = await newer(mallory, await rec(mallory, START, 2, { key: ra.ek }));
  const admins = await newer(alice, await rec(alice, c1, 2, { key: ra.ek }));
  const mine = [...base(), ...rows(above, mallory)];

  it('blocks on a newer record above the applied epoch, row or stub, and badges it', () => {
    expect(blocks(mine)).toBe('W23:mallory W5b:mallory');
    expect(badges(mine)).toBe('W23:mallory');
    const stubbed = [...base(), ...rows(above, mallory).map(stub)];
    expect(blocks(stubbed)).toBe('W23:mallory W5b:mallory');
    expect(blocks(mine, { isRevoked: (d) => d === mallory.w.deviceId })).toContain('W23');
  });

  it('keeps the W5b exits, but none for a room admin author', async () => {
    const removing = { removingUsers: [mallory.user, alice.user] };
    expect(blocks(mine, removing, bob)).toBe('');
    expect(blocks(mine, removing)).toContain('W23:mallory');
    expect(blocks([...base(), ...rows(admins)], removing, bob)).toBe('W23:alice W5b:alice');
    const later = await newer(mallory, await rec(mallory, START, 4, { key: ra.ek }));
    const removed = [...base(), ...rows(gone), ...rows(later, mallory)];
    expect([blocks(removed), badges(removed)]).toEqual(['', 'W23:mallory W5b:mallory']);
    expect(blocks([...removed, ...rows(back)])).toContain('W23:mallory');
  });

  it('only badges a newer record at an applied epoch, unless it is the record being rewritten', async () => {
    const old = await newer(bob, await rec(bob, START, 1));
    const entries = [...base(), ...rows(old, bob)];
    expect([blocks(entries), badges(entries)]).toEqual(['', 'W23:bob']);
    const { recordId } = last(old);
    expect(blocks(entries, { recordId })).toBe('W23:bob');
    expect(
      blocks(entries.slice(0, -1).concat(stub(entries.at(-1) as C.HeldRow)), { recordId }),
    ).toBe('W23:bob');
    expect(blocks(entries, { recordId: id(8) })).toBe('');
    expect(blocks([], { recordId, entries })).toContain('W23:bob');
  });

  it('lets a later version at a known format win the record, not an older one', async () => {
    const first = await rec(bob, START, 1);
    const { recordId } = last(first);
    const second = await newer(
      bob,
      await rec(bob, after(first), 1, { header: { recordId, version: 2 } }),
    );
    const third = await rec(bob, after(second), 1, { header: { recordId, version: 3 } });
    const two = [...base(), ...rows(first, bob), ...rows(second, bob)];
    expect(blocks(two, { recordId })).toBe('W23:bob');
    expect(blocks([...two, ...rows(third, bob)], { recordId })).toBe('');
  });
});

describe('replayWithFormatHold', async () => {
  const first = await newer(alice, await rec(alice, c1, 2, { key: ra.ek }));
  const early = [...base(), ...rows(first), ...rows(ra)];
  const hold = (entries: C.Held[], replayed?: Partial<SpaceReplayInput>) => {
    const { replay } = input(entries, replayed ? { replayed } : {});
    return { replay, shape: [replay.formatHeldEpoch, [...replay.history.keys()].join()] };
  };

  it('holds a transition with a higher seq than the newer record at its epoch', () => {
    const { replay, shape } = hold(early);
    expect(shape).toEqual([2, '0,1']);
    expect([...replay.pins.keys()]).toEqual([0, 1]);
    const { recordId } = last(ra);
    expect(replay.records.get(`${recordId}/1`)).toEqual({
      ...{ state: 'pending', reason: 'format_hold' },
    });
    expect(blocks(early)).toContain('W23:alice');
    const stubbed = [...base(), ...rows(first).map(stub), ...rows(ra)];
    expect(hold(stubbed).shape).toEqual([2, '0,1']);
  });

  it('holds neither a lower-seq transition nor an epoch an earlier run applied', () => {
    const late = [...base(), ...rows(ra), ...rows(first)];
    expect(hold(late).shape).toEqual([null, '0,1,2']);
    expect(hold(early, { applied: new Map([[2, headOf(ra)]]) }).shape).toEqual([null, '0,1,2']);
    expect(hold(base()).shape).toEqual([null, '0,1']);
  });

  it('lifts the hold by the W5b exits: a non-member, or the transition removing a member', async () => {
    const mine = await newer(mallory, await rec(mallory, START, 2, { key: ra.ek }));
    const from = (b: C.BuiltTransition) => [...base(), ...rows(mine, mallory), ...rows(b)];
    expect(hold(from(ra)).shape).toEqual([2, '0,1']);
    expect(hold(from(gone)).shape).toEqual([null, '0,1,2']);
    const outside = await newer(longName, await rec(longName, START, 2, { key: ra.ek }));
    expect(hold([...base(), ...rows(outside, longName), ...rows(ra)]).shape).toEqual([
      null,
      '0,1,2',
    ]);
  });

  it('holds only for a record at that epoch by a user who was a member before it', async () => {
    const old = await newer(alice, await rec(alice, c1, 1));
    expect(hold([...base(), ...rows(old), ...rows(ra)]).shape).toEqual([null, '0,1,2']);
    const joining = await newer(mallory, await rec(mallory, START, 3, { key: ra.ek }));
    const entries = [...base(), ...rows(gone), ...rows(joining, mallory), ...rows(back)];
    expect(hold(entries).shape).toEqual([null, '0,1,2,3']);
  });

  it("holds a joiner's admission too, having no earlier state to exit by", async () => {
    const early = await newer(alice, await rec(alice, c1, 2, { key: ra.ek }));
    const joiner = await person('erin');
    const view1 = { ...view(t1), recipients: [...recipients, joiner.recipient] };
    const admit = await C.buildTransition(alice.w, view1, {
      adds: [add(joiner, 'member', 'from-join')],
    });
    const run = (entries: C.Held[]) =>
      input(entries, { replayed: { knownKeys: new Map() } }, joiner).replay;
    expect([...run([...base(), ...rows(admit)]).history.keys()]).toEqual([2]);
    const held = run([...base(), ...rows(early), ...rows(admit)]);
    expect([held.formatHeldEpoch, held.history.size]).toEqual([2, 0]);
  });

  it('keeps holding for a room admin author even when the transition removes them', async () => {
    const theirs = await newer(bob, await rec(bob, START, 2, { key: ra.ek }));
    const drop = await C.buildTransition(alice.w, view(t1), { removes: [bob.user] });
    expect(hold([...base(), ...rows(theirs, bob), ...rows(drop)]).shape).toEqual([2, '0,1']);
  });
});

describe('writeIfAllowed', () => {
  it('runs the signer only for an allowed write', async () => {
    const entries = base();
    const sign = vi.fn(() => Promise.resolve('sealed'));
    const stale = await writeIfAllowed(input(entries, { epoch: 0 }), sign);
    expect([stale.status, brief(stale.decision.blocks)]).toEqual(['blocked', 'stale_epoch:']);
    expect(sign).not.toHaveBeenCalled();
    const ok = await writeIfAllowed(input(entries), sign);
    expect(ok).toMatchObject({ status: 'written', value: 'sealed' });
    expect(sign).toHaveBeenCalledTimes(1);
  });
});
