import { describe, expect, it } from 'vitest';
import { publicKeyFromJwk } from '../../src/v2/device-keystore.js';
import { deviceCertCodec, generateUserKeys, signObject } from '../../src/v2/identity.js';
import { uekBindingCodec, type UserRef } from '../../src/v2/identity.js';
import * as K from '../../src/v2/keyring.js';
import { admitJoiner, checkMemberList, type JoinResult } from '../../src/v2/keyring-joiner.js';
import type { Held, HeldRow, ReplayInput, Verdict } from '../../src/v2/keyring-replay.js';
import * as W from '../../src/v2/keyring-writer.js';
import * as R from '../../src/v2/records.js';
import { MemoryKeyStore } from '../../src/v2/testing/memory-keystore.js';

const SPACE = '01890a5d-ac96-774b-bcce-b30200000d01';
const kPub = K.kPub(SPACE);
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
type B = { records: R.RecordEnvelope[] };
const people = await Promise.all('alice bob carol dave'.split(' ').map((n, i) => person(n, i + 1)));
const [alice, bob, carol, dave] = people as [P, P, P, P];
const recipients = people.map((p) => p.recipient);

let clock = 0;
const rows = (b: B, p: P): HeldRow[] =>
  b.records.map((record) => ({ seq: ++clock, record, ctx: p.ctx }));
const view = (b: W.BuiltTransition, counters = b.counters, state = b.state): W.KeyringView => {
  const parent = R.chainLinkOf(b.records.at(-1) as R.RecordEnvelope);
  return { spaceId: SPACE, seen: {}, recipients, counters, state, parent, ek: b.ek };
};
const add = (p: P, role: K.Role, history: W.Add['history'] = 'from-join') => ({
  adds: [{ ...p.user, role, history }],
});
const space = { spaceId: SPACE, counters: START, seen: {} };
const g = await W.buildGenesis(alice.w, space, alice.recipient);
const t1 = await W.buildTransition(alice.w, view(g), add(bob, 'admin', 'all'));
const adm = await W.buildTransition(alice.w, view(t1), add(carol, 'member'));
const r3 = await W.buildTransition(alice.w, view(adm), {});
const rot = await W.buildTransition(bob.w, view(t1, START), {});
const byBob = await W.buildTransition(bob.w, view(t1, START), add(carol, 'member'));

const idOf = (b: B, i = -1) => (b.records.at(i) as R.RecordEnvelope).recordId;
const headOf = (b: B) => R.keyringHeadOf(R.chainLinkOf(b.records.at(-1) as R.RecordEnvelope));
const verdict = (res: JoinResult, b: B, i = -1) => res.records.get(`${idOf(b, i)}/1`);
const said = (v: Verdict | undefined) => (v ? [v.state, v.reason ?? []].flat().join(':') : 'none');
// "<tip or -> <state[:reason] of each given record> <warning codes>", one line per outcome.
const look = (res: JoinResult, ...bs: [B, number?][]) =>
  [res.chain.at(-1)?.record.recordId ?? '-']
    .concat(bs.map(([b, i]) => said(verdict(res, b, i))))
    .concat(res.warnings.map((w) => w.code))
    .join(' ');
const admit = (entries: Held[], extra: Partial<ReplayInput> = {}) =>
  admitJoiner({
    ...{ spaceId: SPACE, entries, self: carol.user, uekSecret: carol.uek.secretKey },
    ...{ ownDevices: new Set([carol.w.deviceId]), isRevokedAbove: () => false, fullResync: false },
    ...extra,
  });
const stub = (r: HeldRow): Held => ({ ...r, stub: R.chainLinkOf(r.record), author: r.ctx.author });
const held = (...parts: [B, P][]) => {
  clock = 0;
  return [g, t1].flatMap((b) => rows(b, alice)).concat(parts.flatMap(([b, p]) => rows(b, p)));
};
// adm's record i signed again over another inner: what an inviter that lies can write.
async function forge(i: number, change: (inner: R.RecordInner) => R.RecordInner, key = adm.ek) {
  const record = adm.records.at(i) as R.RecordEnvelope;
  const read = R.verifyRecord(record, { ...alice.ctx, canWrite: () => true, keys: [key] });
  if (read.status !== 'verified') throw new Error('newer format');
  const { format: _f, nonce: _n, ciphertext: _c, signature: _s, ...header } = record;
  const forged = await R.encryptRecord(header, change(read.inner), key, alice.w.store);
  return { records: adm.records.map((r) => (r === record ? forged : r)) };
}
const list = (members: K.Member[]) => (inner: R.RecordInner) => ({
  ...inner,
  payload: { kind: 'member_list', members },
});
const members = [...adm.state.members.values()];

describe('admitJoiner', () => {
  it('takes the member_list state and only EK of its epoch (INVARIANT #14), then replays on', async () => {
    const leave = await W.buildLeave(carol.w, view(adm, START));
    const res = admit(held([adm, alice], [leave, carol], [r3, alice]));
    expect(said(verdict(res, leave))).toBe('applied:leave');
    expect(res.chain.map((c) => c.state)).toEqual([adm.state, r3.state]);
    expect(res.chain.map((c) => c.bundle)).toEqual([{ ek: adm.ek }, { ek: r3.ek }]);
    expect(look(res, [adm], [adm, 0], [t1], [g])).toBe(`${idOf(r3)} applied applied none none`);
  });

  it('skips a list demoting the inviter, a sealed list that differs, a bad batch or epoch (W10)', async () => {
    const forged = await Promise.all([
      forge(-2, list(members.map((m) => ({ ...m, role: 'member' })))),
      forge(-2, list(members.map((m) => ({ ...m, role: 'admin' })))),
      forge(-2, list(members.filter((m) => m.userId !== bob.user.userId))),
      forge(0, list(members)),
      forge(-2, (inner) => ({ ...inner, deleted: true })),
      forge(-2, (inner) => ({ ...inner, payload: { n: 1 } })),
      forge(-1, (i) => ({ ...i, payload: { ...(i.payload as object), epoch: 3 } }), kPub),
    ]);
    const results = forged.map((b) => look(admit(held([b, alice])), [adm]).split(' ')[1]);
    expect(results.join(' ')).toBe(
      'skipped:author_not_admin skipped:sealed_mismatch skipped:sealed_mismatch skipped:member_list_mismatch ' +
        'skipped:not_in_transition skipped:not_in_transition skipped:epoch_mismatch',
    );
  });

  it("skips an inviter not admin in the parent's sealed; a non-admin's lower seq or stub does not hold", async () => {
    const t1m = await W.buildTransition(alice.w, view(g), add(bob, 'member', 'all'));
    const forged = new Map(t1m.state.members);
    forged.set(K.memberKey(bob.user), { ...bob.user, role: 'admin' });
    const asBob = view(t1m, START, { epoch: 1, members: forged });
    const byBob = await W.buildTransition(bob.w, asBob, add(carol, 'member'));
    const byAlice = await W.buildTransition(alice.w, view(t1m), add(carol, 'member'));
    clock = 0;
    const base = [g, t1m].flatMap((b) => rows(b, alice));
    const res = admit([...base, ...rows(byBob, bob), ...rows(byAlice, alice)]);
    expect(look(res, [byBob], [byBob, 0])).toBe(
      `${idOf(byAlice)} skipped:author_not_admin superseded W10`,
    );
    const leave = rows(await W.buildLeave(bob.w, view(t1m, START)), bob).map(stub);
    const seen = { [bob.w.deviceId]: 1 };
    const covering = await W.buildTransition(alice.w, { ...view(t1m), seen }, add(carol, 'member'));
    expect(look(admit([...base, ...leave, ...rows(covering, alice)]))).toBe(idOf(covering));
  });

  it('applies the lowest seq of two admissions on one parent, silently', async () => {
    const res = admit(held([adm, alice], [byBob, bob]));
    expect(look(res, [byBob], [byBob, 0])).toBe(`${idOf(adm)} superseded superseded`);
  });

  it('keeps an applied or own-chain admission final over a lower-seq rival served late (W16)', async () => {
    const leave = await W.buildLeave(carol.w, view(r3, START));
    const entries = held([rot, bob], [adm, alice], [r3, alice], [leave, carol]);
    const applied = new Map([[2, headOf(adm)]]);
    const final = `${idOf(r3)} superseded:lower_seq_rival applied:leave W16`;
    expect(look(admit(entries, { applied, ownDevices: new Set() }), [rot], [leave])).toBe(final);
    expect(look(admit(entries), [rot], [leave])).toBe(final);
    const other = new Map([[2, { ...headOf(adm), hash: headOf(r3).hash }]]);
    const revoked = admit(entries, { isRevokedAbove: () => true });
    const wrongHash = admit(entries, { ownDevices: new Set(), applied: other });
    const dropped = '- superseded:lower_seq_rival superseded:parent_not_applied none';
    for (const res of [revoked, wrongHash]) expect(look(res, [adm], [r3], [leave])).toBe(dropped);
    const rotB = await W.buildTransition(bob.w, view(adm, START), {});
    const above = admit(held([adm, alice], [rotB, bob], [r3, alice], [leave, carol]));
    expect(look(above, [rotB])).toBe(`${idOf(r3)} superseded:lower_seq_rival W16`);
    const twice = admit(held([byBob, bob], [adm, alice]), { applied, ownDevices: new Set() });
    expect(look(twice, [byBob])).toBe(`${idOf(adm)} superseded:lower_seq_rival W16`);
  });

  it('supersedes a transition built on a rival the joiner superseded (W16)', async () => {
    const onBob = await W.buildTransition(bob.w, view(byBob), add(dave, 'member'));
    const res = admit(held([adm, alice], [byBob, bob], [onBob, bob]), { fullResync: true });
    const want = `${idOf(adm)} superseded:parent_not_applied superseded W16`;
    expect(look(res, [onBob], [onBob, 0])).toBe(want);
    expect(res.warnings[0]?.recordIds).toEqual([idOf(onBob), idOf(byBob)]);
  });

  it('raises W16 for a competitor into the admitted epoch on another parent', async () => {
    const t1x = await W.buildTransition(alice.w, view(g, adm.counters), add(dave, 'admin', 'all'));
    const other = await W.buildTransition(alice.w, view(t1x), {});
    const res = admit(held([t1x, alice], [other, alice], [adm, alice]));
    expect(look(res, [other])).toBe(`${idOf(adm)} superseded:other_parent W16`);
    expect(res.warnings[0]?.recordIds).toEqual([idOf(other), idOf(adm)]);
  });

  it('holds on a missing parent, batch row, covered record or bundle; throws on a bad signature', async () => {
    const [first, row, epoch] = held([adm, alice]).slice(-3) as [HeldRow, HeldRow, HeldRow];
    const noParent = held([adm, alice]).filter((r) => r.record.recordId !== idOf(t1));
    const leave = rows(await W.buildLeave(bob.w, view(t1, START)), bob);
    const seen = { [bob.w.deviceId]: 1 };
    const covering = await W.buildTransition(alice.w, { ...view(t1), seen }, add(carol, 'member'));
    expect(look(admit([...held(), ...leave, ...rows(covering, alice)]))).toBe(idOf(covering));
    const gap = (...ls: Held[]) => [...held(), ...ls, ...rows(covering, alice)];
    const cases = [noParent, [...held(), first, stub(row), epoch], gap(), gap(...leave.map(stub))];
    const base = held();
    const [f, , e] = rows(await forge(-1, (i) => ({ ...i, seen: {} }), kPub), alice);
    cases.push([...base, f as HeldRow, e as HeldRow]);
    for (const entries of cases) {
      const last = (entries.at(-1) as HeldRow).record.recordId;
      expect(said(admit(entries).records.get(`${last}/1`))).toBe('pending:incomplete');
      expect(look(admit(entries, { fullResync: true }))).toBe('- W5');
    }
    const onPending = admit([...held(), first, stub(row), epoch, ...rows(r3, alice)]);
    expect(look(onPending, [r3])).toBe('- pending:awaiting');
    const wrongKey = admit(held([adm, alice]), { uekSecret: dave.uek.secretKey, fullResync: true });
    expect(look(wrongKey, [adm], [adm, 0])).toBe('- pending:no_key pending');
    const [last, ...rest] = held([adm, alice]).reverse() as [HeldRow, ...HeldRow[]];
    const forged = { ...last, record: { ...last.record, signature: new Uint8Array(64) } };
    expect(() => admit([...rest, forged])).toThrow(R.RecordError);
  });
});

describe('checkMemberList (W17)', () => {
  const link = (i: number) => R.chainLinkOf(adm.records.at(i) as R.RecordEnvelope);
  const opened = (members: K.Member[]): K.GenesisTransition => ({
    ...{ author: alice.user, ek: adm.ek },
    epochRecord: {
      ...{ header: link(-1), key: kPub, keyringHead: null },
      payload: { kind: 'epoch', epoch: 2, sealed: [] },
    },
    records: [{ header: link(-2), payload: { kind: 'member_list', members }, key: adm.ek }],
  });
  it('passes an equal list or none; refuses a replayed state of another epoch', () => {
    expect(checkMemberList(adm.state, opened(members))).toEqual({ ignored: false });
    const none = { ...opened(members), records: [] };
    expect(checkMemberList(adm.state, none)).toEqual({ ignored: false });
    expect(() => checkMemberList(t1.state, opened(members))).toThrow(K.KeyringError);
  });

  it('ignores a list that adds a role, drops a member or changes historyFrom, naming the inviter', () => {
    const lies = [
      members.map((m) => ({ ...m, role: 'admin' as const })),
      members.filter((m) => m.userId !== bob.user.userId),
      members.map(({ historyFrom: _h, ...m }) => m),
    ];
    const warning = { code: 'W17', deviceIds: [alice.w.deviceId], recordIds: [idOf(adm)] };
    for (const lie of lies)
      expect(checkMemberList(adm.state, opened(lie))).toEqual({ ignored: true, warning });
  });
});
