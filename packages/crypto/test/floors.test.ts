import { v7 as uuidv7 } from 'uuid';
import { describe, expect, it } from 'vitest';
import { publicKeyFromJwk } from '../src/device-keystore.js';
import { deviceCertCodec, generateUserKeys, signObject } from '../src/identity.js';
import { uekBindingCodec, type UserRef } from '../src/identity.js';
import * as K from '../src/keyring.js';
import * as W from '../src/keyring-writer.js';
import { admitJoiner } from '../src/keyring-joiner.js';
import { replayFrom, replayKeyring, type Held, type HeldRow } from '../src/keyring-replay.js';
import type { AppliedEpoch, ReplayInput, ReplayResult } from '../src/keyring-replay.js';
import * as R from '../src/records.js';
import { MemoryKeyStore } from '../src/testing/memory-keystore.js';
import { writeBadges, writeBlocks, type WriteInput } from '../src/write-rules.js';

const SPACE = '01890a5d-ac96-774b-bcce-b30200000f36';
const START: W.Counters = { devSeq: 0, prevHash: R.GENESIS_PREV_HASH };
async function person(name: string, n: number) {
  const user: UserRef = { userId: `u_${name}`, serverName: 'a.example' };
  const { uek, umk } = generateUserKeys();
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
  return { user, uek, ctx, recipient, w: { store, deviceId, user } };
}
type P = Awaited<ReturnType<typeof person>>;
type B = { records: R.RecordEnvelope[]; counters: W.Counters };
const people = await Promise.all(
  'alice bob carol mallory'.split(' ').map((n, i) => person(n, i + 1)),
);
const [alice, bob, carol, mallory] = people as [P, P, P, P];
const [A, Bd] = [alice.w.deviceId, bob.w.deviceId];

let clock = 0;
const rows = (b: B, p: P = alice): HeldRow[] =>
  b.records.map((record) => ({ seq: ++clock, record, ctx: p.ctx }));
const stub = ({ seq, record, ctx }: HeldRow): Held => {
  const { userId, serverName } = ctx.author;
  return { seq, stub: R.chainLinkOf(record), author: { userId, serverName } };
};
const link = (b: B, i = -1) => R.chainLinkOf(b.records.at(i) as R.RecordEnvelope);
const view = (b: W.BuiltTransition, counters = b.counters, seen = {}): W.KeyringView => {
  const recipients = people.map((p) => p.recipient);
  return { spaceId: SPACE, seen, recipients, counters, state: b.state, parent: link(b), ek: b.ek };
};
type Spec = [
  epoch: number,
  key: Uint8Array,
  head: R.KeyringHead | null,
  body?: unknown,
  v?: number,
];
async function write(p: P, c: W.Counters, ...[epoch, key, head, payload = {}, version = 1]: Spec) {
  const h = { spaceId: SPACE, recordId: uuidv7(), epoch, schemaVersion: 1, version };
  const own = { authorDeviceId: p.w.deviceId, devSeq: c.devSeq + 1, prevHash: c.prevHash };
  const inner = { payload, deleted: false, seen: {}, keyringHead: head };
  const record = await R.encryptRecord({ ...h, ...own }, inner, key, p.w.store);
  const l = R.chainLinkOf(record);
  const prevHash = R.recordHash(l, l.nonce, l.ciphertextHash);
  return { records: [record], counters: { devSeq: l.devSeq, prevHash } };
}
const headOf = (b: B) => R.keyringHeadOf(link(b));
const add = (p: P, role: K.Role, history: W.Add['history'] = 'all') => ({
  ...p.user,
  role,
  history,
});

const space = { spaceId: SPACE, counters: START, seen: {} };
const g = await W.buildGenesis(alice.w, space, alice.recipient);
const members = [add(bob, 'admin'), add(carol, 'member'), add(mallory, 'member')];
const t1 = await W.buildTransition(alice.w, view(g), { adds: members });
// Alice's dev_seq 9 is the record the purge takes.
const gone = await write(alice, t1.counters, 1, t1.ek, headOf(t1));
const removal = { removes: [mallory.user] };
const t2 = await W.buildTransition(alice.w, view(t1, gone.counters), removal);

const knownKeys = new Map([[0, { ek: g.ek, hk: g.hk }]]);
const io = (entries: Held[], p: P, extra: Partial<ReplayInput>): ReplayInput => ({
  ...{ spaceId: SPACE, entries, self: p.user, uekSecret: p.uek.secretKey, knownKeys },
  ...{ ownDevices: new Set([p.w.deviceId]), isRevokedAbove: () => false, fullResync: true },
  ...extra,
});
const replay = (entries: Held[], floors?: Record<string, number>) =>
  replayKeyring(io(entries, carol, floors ? { floors } : {}));
const verdict = (res: Pick<ReplayResult, 'records'>, b: B, i = -1) =>
  res.records.get(`${link(b, i).recordId}/${String(link(b, i).version)}`);
const codes = (res: { warnings: { code: string }[] }) => res.warnings.map((w) => w.code).join(' ');
const epochOf = (res: Pick<ReplayResult, 'chain'>) => res.chain.at(-1)?.state.epoch;
const incomplete = { state: 'pending', reason: 'incomplete' };

function writing(entries: Held[], floors: Record<string, number>, keyring: ReplayResult) {
  const epoch = keyring.chain.at(-1)?.state.epoch ?? 0;
  const base = { spaceId: SPACE, entries, knownKeys, keyring, epoch, floors };
  return { ...base, isRevoked: () => false, heldW12: true } satisfies WriteInput;
}
const blockCodes = (input: WriteInput) => writeBlocks(input).map((b) => b.code);

const before = () => [...rows(g), ...rows(t1)];

describe('replayKeyring / replayFrom with purge floors', () => {
  const entries = [...before(), ...rows(t2)];

  it('applies across a purged dev_seq only with a high enough floor of that device', () => {
    expect([epochOf(replay(entries, { [A]: 9 })), codes(replay(entries, { [A]: 9 }))]).toEqual([
      2,
      '',
    ]);
    for (const floors of [undefined, {}, { [A]: 8 }, { [Bd]: 9 }]) {
      const res = replay(entries, floors);
      expect([epochOf(res), verdict(res, t2), codes(res)]).toEqual([1, incomplete, 'W5']);
    }
  });

  it('replayFrom honours the floor too', () => {
    const full = replay(entries, { [A]: 9 });
    const applied = full.chain[1] as AppliedEpoch;
    const keys = new Map([[1, applied.bundle as K.Bundle]]);
    const from = (floors: Record<string, number>) =>
      epochOf(replayFrom({ applied, keys }, io(entries, carol, { floors })));
    expect([from({ [A]: 9 }), from({})]).toEqual([2, 1]);
  });

  it('keeps a transition with a stub in the batch range above the floor incomplete', () => {
    const [remove, epoch] = rows(t2) as [HeldRow, HeldRow];
    const res = replay([...before(), stub(remove), epoch], { [A]: 9 });
    expect([epochOf(res), verdict(res, t2)]).toEqual([1, incomplete]);
  });

  it('a purged admin stub the floor makes valid and on top keeps the transition incomplete', async () => {
    const start = { devSeq: 1, prevHash: R.GENESIS_PREV_HASH };
    const v2 = await write(bob, start, 1, t1.ek, headOf(t1), {}, 2);
    const t = await W.buildTransition(alice.w, view(t1, t1.counters, { [Bd]: 2 }), {});
    const all = [...before(), stub(rows(v2, bob)[0] as HeldRow), ...rows(t)];
    expect(verdict(replay(all, { [Bd]: 2 }), t)).toEqual(incomplete);
    expect(verdict(replay(all, { [Bd]: 1 }), t)).toEqual({ state: 'applied' });
  });

  it('throws on a floor that is not a positive integer', () => {
    for (const n of [0, -1, 1.5, Number.NaN])
      expect(() => replay(entries, { [A]: n })).toThrow(R.RecordError);
  });
});

describe('a forged high floor never turns a withheld record into an invalid transition', () => {
  const high = { [A]: 1000, [Bd]: 1000 };
  const expectHeld = (entries: Held[], t: B) => {
    const res = replay(entries, high);
    expect([epochOf(res), verdict(res, t), codes(res)]).toEqual([1, incomplete, 'W5']);
    const blocks = blockCodes(writing(entries, high, res));
    expect(blocks).toContain('W5b');
    expect(blocks).not.toContain('W19');
    expect(writeBadges(writing(entries, high, res))).toEqual([]);
  };

  it('withheld remove of the batch', () => {
    const [remove, epoch] = rows(t2) as [HeldRow, HeldRow];
    const hidden = [...before(), ...rows(gone), epoch];
    expectHeld(hidden, t2);
    const served = replay([...hidden, remove], high);
    expect([epochOf(served), verdict(served, t2, 0)]).toEqual([2, { state: 'applied' }]);
  });

  it('a gap in the batch range alone, with no `seen` entry for the author', async () => {
    const bare = await reseal(t2, {});
    const [remove, epoch] = rows(bare) as [HeldRow, HeldRow];
    const hidden = [...before(), ...rows(gone), epoch];
    expectHeld(hidden, bare);
    expect(epochOf(replay([...hidden, remove], high))).toBe(2);
  });

  it('withheld covered demotion, which only a `seen` entry shows', async () => {
    const op = { kind: 'membership', action: 'role', ...bob.user, role: 'member' };
    const demotion = await write(bob, START, 1, t1.ek, headOf(t1), op);
    const payload = op as K.MembershipPayload;
    const change = { author: bob.user, authorDeviceId: Bd, devSeq: 1, payload };
    const covered = { roleChanges: [change], keyShares: [] };
    const t = await W.buildTransition(
      alice.w,
      { ...view(t1, t1.counters, { [Bd]: 1 }), covered },
      {},
    );
    const hidden = [...before(), ...rows(t)];
    expectHeld(hidden, t);
    const served = replay([...hidden, ...rows(demotion, bob)], high);
    expect(served.chain.at(-1)?.state.members.get(K.memberKey(bob.user))?.role).toBe('member');
  });

  it('withheld genesis record', () => {
    const [add0, , epoch] = rows(g) as [HeldRow, HeldRow, HeldRow];
    const res = replayKeyring(io([add0, epoch], alice, { floors: high }));
    expect([res.chain, verdict(res, g), codes(res)]).toEqual([[], incomplete, 'W5']);
  });
});

// The epoch record signed again, as an admin that misbehaves can: `seen` without its own device,
// and optionally `sealed` missing `who`.
async function reseal(b: B, seen: Record<string, number>, who?: P): Promise<B> {
  const record = b.records.at(-1) as R.RecordEnvelope;
  const ctx = { ...alice.ctx, canWrite: () => true, keys: [K.kPub(SPACE)] };
  const { inner } = R.verifyRecord(record, ctx) as R.VerifiedRecord;
  const payload = inner.payload as K.EpochPayload;
  const sealed = payload.sealed.filter((s) => s.userId !== who?.user.userId);
  const { format: _f, nonce: _n, ciphertext: _c, signature: _s, ...header } = record;
  const next = { ...inner, seen, payload: { ...payload, sealed } };
  const resealed = await R.encryptRecord(header, next, K.kPub(SPACE), alice.w.store);
  return { records: [...b.records.slice(0, -1), resealed], counters: b.counters };
}

describe('writeBlocks: W19 completeness with purge floors', async () => {
  // dev_seq 9 purged, 10 held at epoch 1: neither the batch nor `seen` needs the floor.
  const kept = await write(alice, gone.counters, 1, t1.ek, headOf(t1));
  const rotation = await W.buildTransition(alice.w, view(t1, kept.counters), {});
  const bad = await reseal(rotation, {}, bob);
  const entries = [...before(), ...rows(kept), ...rows(bad)];

  it('with its own dev_seq in `seen`, as every writer puts it, the same one stays pending', async () => {
    const honest = await W.buildTransition(alice.w, view(t1, kept.counters), {});
    const dropped = await reseal(honest, { [A]: 10 }, bob);
    const res = replay([...before(), ...rows(kept), ...rows(dropped)], { [A]: 9 });
    expect([verdict(res, dropped), codes(res)]).toEqual([incomplete, 'W5']);
  });

  it('a floor that was not needed leaves the transition invalid and W19 sees it complete', () => {
    const res = replay(entries, { [A]: 9 });
    expect([verdict(res, bad)?.state, codes(res)]).toEqual(['skipped', 'W10']);
    expect(blockCodes(writing(entries, { [A]: 9 }, res))).toEqual(['W19']);
    expect(blockCodes(writing(entries, { [A]: 8 }, res))).toEqual([]);
    expect(blockCodes(writing(entries, {}, res))).toEqual([]);
  });

  it('throws on a floor that is not a positive integer', () => {
    const res = replay(entries, { [A]: 9 });
    for (const n of [0, 1.5, Number.NaN]) {
      const input = writing(entries, { [A]: n }, res);
      expect(() => writeBlocks(input)).toThrow(K.KeyringError);
      expect(() => writeBadges(input)).toThrow(K.KeyringError);
    }
  });
});

describe('admitJoiner with purge floors', async () => {
  const note = await write(alice, g.counters, 0, g.ek, headOf(g));
  const invite = { adds: [add(bob, 'admin'), add(carol, 'member', 'from-join')] };
  const admit = await W.buildTransition(alice.w, view(g, note.counters), invite);
  const join = (entries: Held[], floors?: Record<string, number>) =>
    admitJoiner(io(entries, carol, floors ? { floors } : {}));
  const entries = [...rows(g), ...rows(admit)];

  it('admits across a purged dev_seq only with a high enough floor of that device', () => {
    expect(epochOf(join(entries, { [A]: 4 }))).toBe(1);
    for (const floors of [undefined, { [A]: 3 }, { [Bd]: 4 }]) {
      const res = join(entries, floors);
      expect([res.chain, verdict(res, admit), codes(res)]).toEqual([[], incomplete, 'W5']);
    }
  });

  it('keeps a stub in the batch range above the floor incomplete', () => {
    const [first, ...rest] = rows(admit) as [HeldRow, ...HeldRow[]];
    const res = join([...rows(g), stub(first), ...rest], { [A]: 4 });
    expect(verdict(res, admit)).toEqual(incomplete);
  });

  it('a withheld member_list under a forged floor stays pending, then applies once served', () => {
    const all = rows(admit);
    const list = all.at(-2) as HeldRow;
    const hidden = [...rows(g), ...rows(note), ...all.filter((r) => r !== list)];
    const res = join(hidden, { [A]: 1000 });
    expect([verdict(res, admit), codes(res)]).toEqual([incomplete, 'W5']);
    expect(epochOf(join([...hidden, list], { [A]: 1000 }))).toBe(1);
  });

  it('a gap in the batch range alone keeps a failing admission pending', async () => {
    const bare = await reseal(admit, {});
    const all = rows(bare);
    const hidden = [...rows(g), ...rows(note), ...all.filter((r) => r !== all.at(-2))];
    expect(verdict(join(hidden, { [A]: 1000 }), bare)).toEqual(incomplete);
  });

  it('a failing admission that needed a floor only for `seen` stays pending, else is skipped', async () => {
    const theirs = await write(bob, START, 0, g.ek, headOf(g));
    const built = await W.buildTransition(alice.w, view(g, g.counters, { [Bd]: 1 }), invite);
    const bad = await reseal(built, { [Bd]: 1 }, bob);
    const hidden = [...rows(g), ...rows(bad)];
    const res = join(hidden, { [Bd]: 1 });
    expect([verdict(res, bad), codes(res)]).toEqual([incomplete, 'W5']);
    const served = join([...hidden, ...rows(theirs, bob)], { [Bd]: 1 });
    expect([verdict(served, bad), codes(served)]).toEqual([
      { state: 'skipped', reason: 'sealed_mismatch' },
      'W10',
    ]);
  });

  it('a purged admin stub the floor makes valid and on top keeps the admission incomplete', async () => {
    const v2 = await write(alice, g.counters, 0, g.ek, headOf(g), {}, 2);
    const t = await W.buildTransition(alice.w, view(g, v2.counters), invite);
    const all = [...rows(g), stub(rows(v2)[0] as HeldRow), ...rows(t)];
    expect(verdict(join(all, { [A]: 4 }), t)).toEqual(incomplete);
    expect(epochOf(join(all, { [A]: 3 }))).toBe(1);
  });

  it('throws on a floor that is not a positive integer', () => {
    expect(() => join(entries, { [A]: 0 })).toThrow(R.RecordError);
  });
});
