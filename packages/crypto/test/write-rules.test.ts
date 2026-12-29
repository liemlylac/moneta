import { v7 as uuidv7 } from 'uuid';
import { describe, expect, it } from 'vitest';
import { publicKeyFromJwk } from '../src/device-keystore.js';
import { deviceCertCodec, generateUserKeys, signObject } from '../src/identity.js';
import { uekBindingCodec, type UserRef } from '../src/identity.js';
import * as K from '../src/keyring.js';
import * as W from '../src/keyring-writer.js';
import { replayKeyring, type Held, type HeldRow } from '../src/keyring-replay.js';
import type { AppliedEpoch, ReplayResult } from '../src/keyring-replay.js';
import * as R from '../src/records.js';
import { MemoryKeyStore } from '../src/testing/memory-keystore.js';
import { redoAllowed, rewriteTarget, writeBadges, writeBlocks } from '../src/write-rules.js';
import type { RewriteRecord, WriteBlock, WriteInput } from '../src/write-rules.js';

const SPACE = '01890a5d-ac96-774b-bcce-b30200000f01';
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
  return { name, user, uek, ctx, recipient, w: { store, deviceId, user } };
}
type P = Awaited<ReturnType<typeof person>>;
type B = { records: R.RecordEnvelope[] };
const names = 'alice bob carol mallory dave'.split(' ');
const people = await Promise.all(names.map((n, i) => person(n, i + 1)));
const [alice, bob, carol, mallory, dave] = people as [P, P, P, P, P];
const nameOf = new Map(people.map((p) => [p.w.deviceId, p.name]));
const kPub = K.kPub(SPACE);

let clock = 0;
const rows = (b: B, p: P): HeldRow[] =>
  b.records.map((record) => ({ seq: ++clock, record, ctx: p.ctx }));
const stub = (r: HeldRow): Held => ({ ...r, stub: R.chainLinkOf(r.record), author: r.ctx.author });
const view = (b: W.BuiltTransition, counters = b.counters): W.KeyringView => {
  const recipients = people.map((p) => p.recipient);
  const parent = R.chainLinkOf(b.records.at(-1) as R.RecordEnvelope);
  return { spaceId: SPACE, seen: {}, recipients, counters, state: b.state, parent, ek: b.ek };
};
type Over = { header?: Partial<R.RecordHeader>; deleted?: boolean };
type Args = [epoch: number, key: Uint8Array, head: R.KeyringHead | null, body?: unknown, o?: Over];
const write = async (p: P, c: W.Counters, ...[epoch, key, head, body = {}, o = {}]: Args) => {
  const h = { spaceId: SPACE, recordId: uuidv7(), epoch, schemaVersion: 1, version: 1 };
  const own = { authorDeviceId: p.w.deviceId, devSeq: c.devSeq + 1, prevHash: c.prevHash };
  const inner = { payload: body, deleted: o.deleted ?? false, seen: {}, keyringHead: head };
  const record = await R.encryptRecord({ ...h, ...own, ...o.header }, inner, key, p.w.store);
  const link = R.chainLinkOf(record);
  const prevHash = R.recordHash(link, link.nonce, link.ciphertextHash);
  return { records: [record], counters: { devSeq: link.devSeq, prevHash } };
};
const headOf = (b: B) => R.keyringHeadOf(R.chainLinkOf(b.records.at(-1) as R.RecordEnvelope));
const idOf = (b: B) => (b.records.at(-1) as R.RecordEnvelope).recordId;
const all = (p: P) => ({ ...p.user, role: 'member' as const, history: 'all' as const });

const g = await W.buildGenesis(
  alice.w,
  { spaceId: SPACE, counters: START, seen: {} },
  alice.recipient,
);
const adds = [{ ...all(bob), role: 'admin' as const }, all(carol), all(mallory)];
const t1 = await W.buildTransition(alice.w, view(g), { adds });
const removeMallory = await W.buildTransition(alice.w, view(t1), { removes: [mallory.user] });
const ra = await W.buildTransition(alice.w, view(t1), {});
const bobDropsMallory = await W.buildTransition(bob.w, view(t1, START), {
  removes: [mallory.user],
});
const rb = await W.buildTransition(bob.w, view(t1, START), {});

const base = (): Held[] => [...rows(g, alice), ...rows(t1, alice)];
const held = (...parts: [B, P][]) => [...base(), ...parts.flatMap(([b, p]) => rows(b, p))];
const knownKeys = new Map([[0, { ek: g.ek, hk: g.hk }]]);
const replay = (entries: Held[]) =>
  replayKeyring({
    ...{ spaceId: SPACE, entries, self: carol.user, uekSecret: carol.uek.secretKey, knownKeys },
    ...{ ownDevices: new Set([carol.w.deviceId]), isRevokedAbove: () => false, fullResync: false },
  });
type Keyring = WriteInput['keyring'];
function input(
  entries: Held[],
  extra: Partial<WriteInput> = {},
  keyring: Keyring = replay(entries),
) {
  const epoch = keyring.chain.at(-1)?.state.epoch ?? 0;
  const io = { spaceId: SPACE, entries, knownKeys, keyring, isRevoked: () => false, epoch };
  return { ...io, ...extra };
}
const brief = (list: Pick<WriteBlock, 'code' | 'deviceIds'>[]) =>
  list
    .map((b) => `${b.code}:${b.deviceIds.map((d) => nameOf.get(d)).join(',')}`)
    .sort()
    .join(' ');
const blocks = (entries: Held[], extra?: Partial<WriteInput>) =>
  brief(writeBlocks(input(entries, extra)));
const badges = (entries: Held[], extra?: Partial<WriteInput>) =>
  brief(writeBadges(input(entries, extra)));

describe('writeBlocks: epoch and preconditions', () => {
  it('blocks an epoch below the newest applied, throws on one above it or with no applied state', () => {
    const entries = base();
    expect([blocks(entries, { epoch: 0 }), blocks(entries, { epoch: 1 })]).toEqual([
      'stale_epoch:',
      '',
    ]);
    for (const epoch of [2, 0.5])
      expect(() => writeBlocks(input(entries, { epoch }))).toThrow(K.KeyringError);
    const none = { ...replay(entries), chain: [] };
    expect(() => writeBadges(input(entries, {}, none))).toThrow(K.KeyringError);
  });
});

describe('writeBlocks: W5b causes, exits and carve-outs', () => {
  const served = () => {
    const entries = base();
    return [entries, ...(rows(removeMallory, alice) as [HeldRow, HeldRow])] as const;
  };

  it("hidden revocation: a withheld remove's epoch record blocks, naming Alice, until it is served", () => {
    const [entries, remove, epoch] = served();
    const hidden = [...entries, epoch];
    const res = writeBlocks(input(hidden));
    expect(res).toEqual([
      { code: 'W5b', deviceIds: [alice.w.deviceId], recordIds: [idOf(removeMallory)] },
    ]);
    expect(blocks(hidden, { removingUsers: [alice.user], isRevoked: () => true })).toBe(
      'W5b:alice',
    );
    expect(blocks([...entries, remove, epoch])).toBe('');
  });

  it("a record naming a pending transition's epoch record blocks, naming its author", async () => {
    const [entries, , epoch] = served();
    const names = await write(bob, START, 1, t1.ek, R.keyringHeadOf(R.chainLinkOf(epoch.record)));
    expect(blocks([...entries, epoch, ...rows(names, bob)])).toBe('W5b:alice W5b:bob');
  });

  it("an admin's stub above the applied epoch blocks until its author's withdrawal; revocation is no exit", async () => {
    const above = await write(alice, t1.counters, 2, ra.ek, headOf(t1));
    const s = stub(rows(above, alice)[0] as HeldRow);
    expect(blocks([...base(), s], { isRevoked: () => true, removingUsers: [alice.user] })).toBe(
      'W5b:alice',
    );
    const wd = { header: { recordId: idOf(above), version: 2 }, deleted: true };
    const withdrawal = await write(alice, above.counters, 1, t1.ek, headOf(t1), null, wd);
    expect(blocks([...base(), s, ...rows(withdrawal, alice)])).toBe('');
    const other = await write(bob, START, 1, t1.ek, headOf(t1), null, wd);
    expect(blocks([...base(), s, ...rows(other, bob)])).toBe('W5b:alice');
  });

  it("a member's stub or unopened row above the applied epoch blocks, except that member's removal", async () => {
    const above = await write(mallory, START, 2, ra.ek, headOf(t1));
    const [row] = rows(above, mallory) as [HeldRow];
    expect([blocks([...base(), stub(row)]), blocks([...base(), row, stub(row)])]).toEqual([
      'W5b:mallory',
      'W5b:mallory',
    ]);
    expect(blocks([...base(), stub(row)], { removingUsers: [mallory.user] })).toBe('');
    expect(blocks([...base(), stub(row)], { removingUsers: [bob.user] })).toBe('W5b:mallory');
  });

  it('a bogus keyringHead blocks; the removal of its author is exempt; once removed it is a badge', async () => {
    const bogus = { recordId: uuidv7(), version: 1, hash: 'A'.repeat(43) };
    const entries = held([await write(mallory, START, 1, t1.ek, bogus), mallory]);
    expect([blocks(entries), badges(entries)]).toEqual(['W5b:mallory', '']);
    expect(blocks(entries, { removingUsers: [mallory.user] })).toBe('');
    const removed = [...entries, ...rows(removeMallory, alice)];
    expect([blocks(removed), badges(removed)]).toEqual(['', 'W5b:mallory']);
  });
});

describe('writeBlocks: W20', async () => {
  const named = await write(bob, bobDropsMallory.counters, 1, t1.ek, headOf(bobDropsMallory));
  const race = held([ra, alice], [bobDropsMallory, bob], [named, bob]);

  it("B's record naming E, which drops Mallory, blocks C, except a removal of E's author B", async () => {
    expect(writeBlocks(input(race))).toEqual([
      { code: 'W20', deviceIds: [bob.w.deviceId], recordIds: [idOf(named), idOf(bobDropsMallory)] },
    ]);
    expect([blocks(race, { removingUsers: [bob.user] }), badges(race)]).toEqual(['', '']);
    const byMallory = await write(mallory, START, 1, t1.ek, headOf(bobDropsMallory));
    const other = held([ra, alice], [bobDropsMallory, bob], [byMallory, mallory]);
    expect(blocks(other, { removingUsers: [mallory.user] })).toBe('W20:mallory,bob');
  });

  it("B's checkpoint, withdrawal or Alice's rotation does not clear it; revoking B does", async () => {
    const checkpoint = await write(bob, named.counters, 2, ra.ek, headOf(ra));
    expect(blocks([...race, ...rows(checkpoint, bob)])).toBe('W20:bob');
    const e = bobDropsMallory.records.at(-1) as R.RecordEnvelope;
    const withdrawal = await W.buildWithdrawal(bob.w, view(ra, checkpoint.counters), e);
    expect(blocks([...race, ...rows(withdrawal, bob)])).toBe('W20:bob');
    const aliceNext = await W.buildTransition(alice.w, view(ra), {});
    expect(blocks([...race, ...rows(aliceNext, alice)])).toBe('W20:bob');
    expect([
      blocks(race, { isRevoked: () => true }),
      badges(race, { isRevoked: () => true }),
    ]).toEqual(['', 'W20:bob']);
  });

  it("an applied rotation from B's device with a higher dev_seq clears it, and so does B's demotion", async () => {
    const redo = await W.buildTransition(bob.w, view(ra, named.counters), {});
    const demoted = await W.buildRoleChange(alice.w, view(ra), bob.user, 'member');
    const demote = [...rows(demoted.role, alice), ...rows(demoted.transition, alice)];
    for (const entries of [
      [...race, ...rows(redo, bob)],
      [...race, ...demote],
    ])
      expect([blocks(entries), badges(entries)]).toEqual(['', 'W20:bob']);
  });

  it('a losing E that drops nobody of the applied state is only a badge', async () => {
    const namesRb = await write(bob, rb.counters, 1, t1.ek, headOf(rb));
    const entries = held([ra, alice], [rb, bob], [namesRb, bob]);
    expect([blocks(entries), badges(entries)]).toEqual(['', 'W20:bob']);
  });
});

describe('writeBlocks: W16, W19, W21', async () => {
  const raRecord = ra.records.at(-1) as R.RecordEnvelope;
  const opened = R.verifyRecord(raRecord, { ...alice.ctx, canWrite: () => true, keys: [kPub] });
  const { sealed } = (opened as R.VerifiedRecord).inner.payload as K.EpochPayload;
  const like = (epoch: number, drop?: P) => {
    const kept = sealed.filter((s) => s.userId !== drop?.user.userId);
    return { kind: 'epoch', epoch, sealed: kept };
  };
  const invalid = await write(alice, t1.counters, 2, kPub, headOf(t1), like(2, bob));

  it('W19 names the admin author of a complete, invalid, skipped transition under a W16', async () => {
    const child = await write(alice, invalid.counters, 3, kPub, headOf(invalid), like(3));
    const res = writeBlocks(input(held([invalid, alice], [child, alice])));
    expect(brief(res)).toBe('W16:alice W19:alice');
    const removing = { removingUsers: [alice.user, bob.user] };
    expect(blocks(held([invalid, alice], [child, alice]), removing)).toBe('W16:alice W19:alice');
    expect(res.find((b) => b.code === 'W19')).toMatchObject({
      recordIds: [idOf(invalid)],
      role: 'admin',
    });
  });

  it('a held W12 over the invalid candidate is W19; without W12 or W16 nothing blocks', () => {
    const entries = held([invalid, alice]);
    expect([blocks(entries), blocks(entries, { heldW12: true })]).toEqual(['', 'W19:alice']);
  });

  it("a skipped transition's superseded batch row above the applied epoch does not block", async () => {
    const op = { kind: 'membership', action: 'remove', ...mallory.user, role: 'member' };
    const rm = await write(alice, t1.counters, 2, ra.ek, headOf(t1), op);
    const withRow = await write(alice, rm.counters, 2, kPub, headOf(t1), like(2, bob));
    const entries = held([rm, alice], [withRow, alice]);
    expect([blocks(entries), blocks(entries, { heldW12: true })]).toEqual(['', 'W19:alice']);
  });

  it('no W19 for an incomplete skipped transition or a non-admin author', async () => {
    const gap = { devSeq: t1.counters.devSeq + 1, prevHash: t1.counters.prevHash };
    const far = await write(alice, gap, 3, kPub, headOf(t1), like(3));
    const child = await write(alice, far.counters, 4, kPub, headOf(far), like(4));
    expect(blocks(held([far, alice], [child, alice]))).toBe('W16:alice');
    const malloryAdmin = new Map(t1.state.members).set(K.memberKey(mallory.user), {
      ...mallory.user,
      role: 'admin' as const,
    });
    const rogue = await W.buildTransition(
      mallory.w,
      { ...view(t1, START), state: { epoch: 1, members: malloryAdmin } },
      {},
    );
    expect(blocks(held([rogue, mallory]), { heldW12: true })).toBe('');
  });

  it('passes W21 through as a block; W17 and W10 are not blocks', () => {
    const entries = base();
    const res: ReplayResult = replay(entries);
    const ids = { deviceIds: [bob.w.deviceId], recordIds: [idOf(g)] };
    const extra = ['W21', 'W17', 'W10'].map((code) => ({ code, ...ids }));
    const keyring = { ...res, warnings: [...res.warnings, ...extra] } as Keyring;
    const removing = { removingUsers: [bob.user] };
    expect(brief(writeBlocks(input(entries, removing, keyring)))).toBe('W21:bob');
  });
});

describe('rewriteTarget', () => {
  const chainOf = (entries: Held[]) => replay(entries).chain;
  const to = (r: RewriteRecord, chain: AppliedEpoch[]) =>
    Object.values(rewriteTarget(r, chain)).join(' ');
  const sealed = [alice, bob, carol].map((p) => ({ ...p.user, role: 'member', enc: '', ct: '' }));
  const losing = { kind: 'epoch', epoch: 2, sealed } as K.EpochPayload;

  it('withdraws keyring records and waits (W18) while the newest epoch seals to a removed user', () => {
    const kept = chainOf(held([ra, alice]));
    const gone = chainOf(held([removeMallory, alice]));
    const cases = [
      to({ epoch: 2, originEpoch: 2, kind: 'membership', keyring: true }, kept),
      to({ epoch: 2, originEpoch: 2, kind: 'transaction', keyring: false, losing }, kept),
    ];
    expect(cases).toEqual(['withdraw', 'wait W18']);
    const ok = [
      to({ epoch: 2, originEpoch: 2, kind: 'transaction', keyring: false, losing }, gone),
      to({ epoch: 1, originEpoch: 1, kind: 'transaction', keyring: false }, kept),
    ];
    expect(ok).toEqual(['rewrite 2 ek', 'rewrite 2 ek']);
  });

  it('uses HK when a from-join member was admitted at or after the record epoch, waits without HK', async () => {
    const adds = [{ ...dave.user, role: 'member' as const, history: 'from-join' as const }];
    const fromJoin = await W.buildTransition(alice.w, view(t1), { adds });
    const chain = chainOf(held([fromJoin, alice]));
    const noHk = [
      ...chain.slice(0, -1),
      { ...(chain.at(-1) as AppliedEpoch), bundle: { ek: fromJoin.ek } },
    ];
    const record = { epoch: 2, originEpoch: 2, kind: 'transaction', keyring: false };
    expect([to(record, chain), to(record, noHk)]).toEqual(['rewrite 2 hk', 'wait W18']);
  });

  it('throws with no applied epoch or without the losing transition parent state', () => {
    expect(() =>
      rewriteTarget({ epoch: 1, originEpoch: 1, kind: 'transaction', keyring: false }, []),
    ).toThrow(K.KeyringError);
    const far = {
      epoch: 1,
      originEpoch: 1,
      kind: 'transaction',
      keyring: false,
      losing: { ...losing, epoch: 9 },
    };
    expect(() => rewriteTarget(far, chainOf(base()))).toThrow(K.KeyringError);
  });
});

describe('redoAllowed', () => {
  it('allows one redo, then one per newly applied epoch, and refuses malformed history', () => {
    expect(redoAllowed({ appliedEpoch: 2, redoneAt: [] })).toBe(true);
    expect(redoAllowed({ appliedEpoch: 2, redoneAt: [2] })).toBe(false);
    expect(redoAllowed({ appliedEpoch: 3, redoneAt: [1, 2] })).toBe(true);
    expect(redoAllowed({ appliedEpoch: 3, redoneAt: [3, 2] })).toBe(false);
    for (const bad of [
      { appliedEpoch: -1, redoneAt: [] },
      { appliedEpoch: 2, redoneAt: [0.5] },
    ])
      expect(() => redoAllowed(bad)).toThrow(K.KeyringError);
  });
});
