import { describe, expect, it, vi } from 'vitest';
import { publicKeyFromJwk } from '../../src/v2/device-keystore.js';
import * as H from '../../src/v2/history.js';
import { deviceCertCodec, generateUserKeys, signObject } from '../../src/v2/identity.js';
import { uekBindingCodec, type UserRef } from '../../src/v2/identity.js';
import * as K from '../../src/v2/keyring.js';
import * as W from '../../src/v2/keyring-writer.js';
import { chainLinkOf, GENESIS_PREV_HASH, verifyRecord } from '../../src/v2/records.js';
import type { RecordEnvelope as Rec } from '../../src/v2/records.js';
import { MemoryKeyStore } from '../../src/v2/testing/memory-keystore.js';

const SPACE = '01890a5d-ac96-774b-bcce-b30200000b01';
async function person(name: string, n: number) {
  const user: UserRef = { userId: `u_${name}`, serverName: 'a.example' };
  const { uek, umk } = generateUserKeys();
  const store = new MemoryKeyStore();
  const deviceId = `01890a5d-ac96-774b-bcce-b3020000010${String(n)}`;
  const dskPub = publicKeyFromJwk(await store.generateSigningKey());
  const cert = { ...user, deviceId, dskPub, securityLevel: 'software' as const, createdAt: 1 };
  const uekPub = uek.publicKey;
  const uekBindingSig = signObject(uekBindingCodec, { ...user, uekPub }, umk.secretKey);
  const [umkPub, trust] = [umk.publicKey, 'pinned' as const];
  const ctx = { cert, certSig: signObject(deviceCertCodec, cert, umk.secretKey) };
  const author = { ...user, umkPub, trust };
  const recipient = { ...author, uekPub, uekBindingSig };
  return { user, uek, ctx: { ...ctx, author }, recipient, w: { store, deviceId, user } };
}
type Person = Awaited<ReturnType<typeof person>>;
const people = await Promise.all(['alice', 'bob', 'carol', 'dave'].map(person));
const [alice, bob, carol, dave] = people as [Person, Person, Person, Person];

type Step = { view: W.KeyringView & H.HistoryView; t: W.BuiltTransition };
const step = (t: W.BuiltTransition): Step => {
  const recipients = people.map((p) => p.recipient);
  const view = { spaceId: SPACE, seen: {}, recipients, counters: t.counters, state: t.state };
  return { t, view: { ...view, parent: chainLinkOf(t.records.at(-1) as Rec), ek: t.ek, hk: t.hk } };
};
const add = (p: Person, h: W.Add['history']): W.Add => ({ ...p.user, role: 'member', history: h });
const open = (rec: Rec | undefined, keys: Uint8Array[]) => {
  const reading = verifyRecord(rec as Rec, { ...alice.ctx, canWrite: () => true, keys });
  if (reading.status !== 'verified') throw new Error(reading.status);
  return reading.inner;
};
const usd = (amount: number) => ({ currency: 'USD', amount });
const eur = (amount: number) => ({ currency: 'EUR', amount });
const id = (i: number) => `01890a5d-ac96-774b-bcce-b3020000020${String(i)}`;
const [X, Y, Z, N] = [id(1), id(2), id(3), id(4)];

const start = { devSeq: 0, prevHash: GENESIS_PREV_HASH };
const space = { spaceId: SPACE, counters: start, seen: {} };
let s = step(await W.buildGenesis(alice.w, space, alice.recipient));
const genesis = s;
type M = H.Money[];
const write = async (recordId: string, version: number, originEpoch: number, b: M, after: M) => {
  const change = { originEpoch, before: b, after, deleted: after.length === 0, at: 7 };
  const payload = after[0] === undefined ? null : { kind: 'transaction', ...after[0] };
  const edit = { recordId, version, schemaVersion: 1, payload, ...change };
  const built = await H.buildEdit(alice.w, s.view, edit);
  s = { ...s, view: { ...s.view, counters: built.counters } };
  return built.records;
};
const preJoin = await write(X, 1, 0, [], [usd(-500)]);
s = step(await W.buildTransition(alice.w, s.view, { adds: [add(bob, 'all')] }));
const e1 = s;
preJoin.push(...(await write(Y, 1, 1, [], [usd(1000)])), ...(await write(Z, 1, 1, [], [eur(200)])));
preJoin.push(...(await write(X, 2, 0, [usd(-500)], [usd(-700)])));
const atJoin = H.balanceOf({ transactions: [usd(-700), usd(1000), eur(200)] });

s = step(await W.buildTransition(alice.w, s.view, { adds: [add(carol, 'from-join')] }));
const e2 = s;
const sealedTo = (t: W.BuiltTransition, p: Person, epoch: number) => {
  const { sealed } = open(t.records.at(-1), [K.kPub(SPACE)]).payload as K.EpochPayload;
  const entry = sealed.find((x) => x.userId === p.user.userId) as K.SealedEntry;
  return K.openBundle(p.uek.secretKey, SPACE, epoch, p.user, entry);
};
const carol2 = sealedTo(e2.t, carol, 2);
const balances = [...atJoin].map(([currency, a]) => ({ currency, amount: Number(a) }));
const snapArgs = { balances, config: [], schemaVersion: 1 };
const snapshot = await H.buildOpeningSnapshot(alice.w, s.view, snapArgs);
s = { ...s, view: { ...s.view, counters: snapshot.counters } };
const postJoin = await write(N, 1, 2, [], [usd(-50)]);
const edits = [
  await write(Y, 2, 1, [usd(1000)], [usd(1200)]),
  await write(Z, 2, 1, [eur(200)], []), // delete
  await write(X, 3, 0, [usd(-700)], [eur(-100)]), // currency move
];
const hidden = edits.map((r) => r[0] as Rec);
const adjustments = edits.flatMap((r) => r.slice(1));

const keysOf = (b: K.Bundle) => [b.ek, ...(b.hk ? [b.hk] : []), K.kPub(SPACE)];
const opens = (r: Rec, keys: Uint8Array[]) => {
  try {
    return Boolean(open(r, keys));
  } catch (e) {
    expect((e as { code?: string }).code).toBe('bad_ciphertext');
    return false;
  }
};
async function refuses(code: string, fn: () => Promise<unknown>) {
  const signs = [alice, bob].map((p) => vi.spyOn(p.w.store, 'sign'));
  const err = await fn().catch((e: unknown) => (e as H.HistoryError).code);
  expect([err, signs.flatMap((x) => x.mock.calls).length]).toEqual([code, 0]);
  vi.restoreAllMocks();
}

describe('from-join invite (INVARIANT #14)', () => {
  it('seals the joiner only EK_{e+1}, so it opens no pre-join version or hidden edit', () => {
    expect([carol2.hk, sealedTo(e2.t, bob, 2).hk]).toEqual([undefined, e2.t.hk]);
    expect(e2.t.state.members.get(K.memberKey(carol.user))?.historyFrom).toBe(2);
    const keyring = [genesis, e1].flatMap((x) => x.t.records.slice(0, -1));
    expect([...keyring, ...preJoin, ...hidden].filter((r) => opens(r, keysOf(carol2)))).toEqual([]);
    expect(hidden.map((r) => [r.epoch, opens(r, [e2.t.hk])])).toEqual(Array(3).fill([2, true]));
    expect(opens(postJoin[0] as Rec, keysOf(carol2))).toBe(true);
    for (const [e, x] of [genesis, e1].entries()) {
      const { sealed } = open(x.t.records.at(-1), [K.kPub(SPACE)]).payload as K.EpochPayload;
      for (const entry of sealed)
        for (const ref of [entry, carol.user])
          expect(() => K.openBundle(carol.uek.secretKey, SPACE, e, ref, entry)).toThrow();
    }
  });

  it('gets no HK at the next rotation either; a delete there stays hidden', async () => {
    const t3 = step(await W.buildTransition(alice.w, s.view, {}));
    const carol3 = sealedTo(t3.t, carol, 3);
    const edit = { recordId: Y, version: 3, schemaVersion: 1, originEpoch: 1, deleted: true };
    const change = { payload: null, before: [usd(1200)], after: [usd(1)], at: 8 };
    const built = await H.buildEdit(alice.w, t3.view, { ...edit, ...change });
    const [version, adjustment] = built.records;
    expect([carol3.hk, opens(version as Rec, keysOf(carol3))]).toEqual([undefined, false]);
    const { payload, seen } = open(adjustment, keysOf(carol3));
    expect([payload, seen[alice.w.deviceId]]).toMatchObject([
      { delta: -1200 },
      built.counters.devSeq - 1,
    ]);
  });

  it('refuses a hidden edit without HK instead of falling back to EK', async () => {
    const edit = { recordId: Y, version: 9, schemaVersion: 1, originEpoch: 1, deleted: false };
    const change = { payload: 1, before: [], after: [], at: 1 };
    const view = { ...e2.view, hk: undefined };
    await refuses('no_hk', () => H.buildEdit(alice.w, view, { ...edit, ...change }));
  });

  it.each([
    [1, false, 'hk'],
    [2, false, 'ek'],
    [2, true, 'hk'],
    [3, true, 'ek'],
  ] as const)('editKeyClass(origin %i, superseded %s) = %s', (origin, sup, want) => {
    expect(H.editKeyClass(e2.t.state, origin, sup)).toBe(want); // from-join member at 2
    expect(H.editKeyClass(e1.t.state, 0, sup)).toBe('ek'); // none
  });
});

describe('balance and opening snapshot', () => {
  it('a from-join member sees the full-history balance after edits, a delete and a currency move', () => {
    const full = H.balanceOf({ transactions: [eur(-100), usd(1200), usd(-50)] });
    const read = (r: Rec | undefined) => open(r, keysOf(carol2)).payload;
    const snap = read(snapshot.records[0]) as H.OpeningSnapshotPayload;
    const from = { author: alice.user, epoch: 2, payload: snap };
    const opening = H.acceptOpeningSnapshot(e2.t.state, carol.user, from);
    const mine = adjustments.map(read) as H.AdjustmentPayload[];
    const view = { snapshot: opening, transactions: [usd(-50)], adjustments: mine };
    expect([H.balanceOf(view), full.get('USD'), full.get('EUR')]).toEqual([full, 1150n, -100n]);
  });

  it('adjustmentsFor nets per currency, skips zero deltas, rejects non-integer or unsafe money', () => {
    const want = [{ kind: 'balance_adjustment', currency: 'EUR', delta: 2, at: 9 }];
    expect(H.adjustmentsFor([usd(5), eur(1)], [usd(5), eur(3)], 9)).toEqual(want);
    for (const m of [usd(0.5), { currency: 'usd', amount: 1 }])
      expect(() => H.balanceOf({ transactions: [m] })).toThrow('bad_amount');
    const big = Number.MAX_SAFE_INTEGER;
    expect(() => H.adjustmentsFor([usd(-big)], [usd(big)], 1)).toThrow('bad_amount');
  });

  it('is written only by an admin at a from-join admission, accepted only on those terms', async () => {
    const args = { balances: [usd(1)], config: null, schemaVersion: 1 };
    await refuses('not_admin', () => H.buildOpeningSnapshot(bob.w, e2.view, args));
    await refuses('not_from_join', () => H.buildOpeningSnapshot(alice.w, e1.view, args));
    const twice = { ...args, balances: [usd(1), usd(2)] };
    await refuses('bad_amount', () => H.buildOpeningSnapshot(alice.w, e2.view, twice));
    const p = { kind: 'opening_snapshot' as const, balances: [usd(1)], config: null };
    const accept = (self: Person, by: Person, epoch: number, payload = p) =>
      H.acceptOpeningSnapshot(e2.t.state, self.user, { author: by.user, epoch, payload });
    expect(() => accept(carol, bob, 2)).toThrow('not_admin');
    expect(() => accept(carol, alice, 1)).toThrow('not_from_join');
    expect(() => accept(bob, alice, 2)).toThrow('not_from_join');
    expect(() => accept(carol, alice, 2, { ...p, balances: twice.balances })).toThrow('bad_amount');
  });
});

describe('upgrade from-join → all', () => {
  const keys = new Map([genesis, e1, e2].map((x, e) => [e, { ek: x.t.ek, hk: x.t.hk }]));
  const view = s.view;

  it('shares every past EK and HK, then a rotation that clears historyFrom and seals HK', async () => {
    const { share, transition } = await H.buildUpgrade(alice.w, view, carol.user, keys);
    const [record] = share.records as [Rec];
    const inner = open(record, [carol2.ek]);
    const payload = K.parseKeyringPayload(inner.payload, 'ek') as K.KeySharePayload;
    const at = { spaceId: SPACE, recordId: record.recordId, payload };
    const shared = H.openKeyShare(carol.uek.secretKey, carol.user, at);
    expect(shared).toEqual(keys);
    const past = [...shared.values()].flatMap(keysOf);
    expect([...preJoin, ...hidden].every((r) => opens(r, past))).toBe(true);
    const upgraded = transition.state.members.get(K.memberKey(carol.user));
    expect(upgraded).toEqual({ ...carol.user, role: 'member' });
    expect(sealedTo(transition, carol, 3).hk).toEqual(transition.hk);
    const seen = open(transition.records.at(-1), [K.kPub(SPACE)]).seen;
    expect(seen[alice.w.deviceId]).toBeGreaterThanOrEqual(record.devSeq);
    expect(() => H.openKeyShare(dave.uek.secretKey, dave.user, at)).toThrow('bad_share');
    expect(() => H.openKeyShare(dave.uek.secretKey, carol.user, at)).toThrow();
    expect(() => H.openKeyShare(carol.uek.secretKey, carol.user, { ...at, recordId: X })).toThrow();
  });

  const unsigned = { ...carol.recipient, uekBindingSig: new Uint8Array(64) };
  const untrusted = { ...carol.recipient, trust: 'untrusted' as const };
  const swap = (e: number, b: K.Bundle) => new Map([...keys, [e, b]]);
  const cases: [string, Person, UserRef, Map<number, K.Bundle>, Partial<W.KeyringView>][] = [
    ['not_admin', bob, carol.user, keys, {}],
    ['not_from_join', alice, bob.user, keys, {}],
    ['incomplete_keys', alice, carol.user, new Map([...keys].slice(1)), {}],
    ['incomplete_keys', alice, carol.user, swap(1, { ek: e1.t.ek }), {}],
    ['incomplete_keys', alice, carol.user, swap(3, { ek: e1.t.ek, hk: e1.t.hk }), {}],
    ['incomplete_keys', alice, carol.user, keys, { ek: e1.t.ek }],
    ['untrusted_recipient', alice, carol.user, keys, { recipients: [unsigned] }],
    ['untrusted_recipient', alice, carol.user, keys, { recipients: [untrusted] }],
  ];
  it.each(cases)('refuses %s before signing', async (code, by, target, k, over) => {
    await refuses(code, () => H.buildUpgrade(by.w, { ...view, ...over }, target, k));
  });
});

describe('key_share plaintext list({ epoch, bundle })', () => {
  const b = { ek: new Uint8Array(32).fill(1), hk: new Uint8Array(32).fill(2) };
  const keys = new Map<number, K.Bundle>().set(0, b).set(5, { ek: b.ek });
  const good = H.encodeShare(keys);
  const mutate = (at: number, v: number) => Uint8Array.from(good, (x, i) => (i === at ? v : x));

  it('round-trips at 4 + 85·n bytes', () => {
    expect([good.length, H.decodeShare(good)]).toEqual([4 + 2 * 85, keys]);
  });

  it.each([
    ['truncated', good.slice(0, -1)],
    ['empty list', good.slice(0, 4)],
    ['count mismatch', mutate(3, 3)],
    ['item length', mutate(7, 80)],
    ['bundle length', mutate(23, 64)],
    ['epochs not ascending', mutate(4 + 85 + 15, 0)],
    ['epoch above 2^53', mutate(4 + 85 + 8, 1)],
  ])('rejects %s', (_, bytes) => {
    expect(() => H.decodeShare(bytes)).toThrow('bad_share');
  });
});
