import { describe, expect, it, vi } from 'vitest';
import { publicKeyFromJwk } from '../src/device-keystore.js';
import * as H from '../src/history.js';
import { deviceCertCodec, generateUserKeys, signObject } from '../src/identity.js';
import { uekBindingCodec, type UserRef } from '../src/identity.js';
import * as K from '../src/keyring.js';
import * as W from '../src/keyring-writer.js';
import { chainLinkOf, GENESIS_PREV_HASH, verifyRecord } from '../src/records.js';
import type { RecordEnvelope as Rec } from '../src/records.js';
import { MemoryKeyStore } from '../src/testing/memory-keystore.js';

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
const write = async (recordId: string, version: number, originEpoch: number, m?: H.Money) => {
  const payload = m ? { kind: 'transaction', ...m } : null;
  const edit = { recordId, version, schemaVersion: 1, kind: 'transaction', payload, originEpoch };
  const built = await H.buildEdit(alice.w, s.view, { ...edit, deleted: !m });
  s = { ...s, view: { ...s.view, counters: built.counters } };
  return built.records;
};
const preJoin = await write(X, 1, 0, usd(-500));
s = step(await W.buildTransition(alice.w, s.view, { adds: [add(bob, 'all')] }));
const e1 = s;
preJoin.push(...(await write(Y, 1, 1, usd(1000))), ...(await write(Z, 1, 1, eur(200))));
preJoin.push(...(await write(X, 2, 0, usd(-700))));

s = step(await W.buildTransition(alice.w, s.view, { adds: [add(carol, 'from-join')] }));
const e2 = s;
const sealedTo = (t: W.BuiltTransition, p: Person, epoch: number) => {
  const { sealed } = open(t.records.at(-1), [K.kPub(SPACE)]).payload as K.EpochPayload;
  const entry = sealed.find((x) => x.userId === p.user.userId) as K.SealedEntry;
  return K.openBundle(p.uek.secretKey, SPACE, epoch, p.user, entry);
};
const carol2 = sealedTo(e2.t, carol, 2);
const postJoin = await write(N, 1, 2, usd(-50));
const hidden = [
  ...(await write(Y, 2, 1, usd(1200))),
  ...(await write(Z, 2, 1)), // delete
  ...(await write(X, 3, 0, eur(-100))), // currency move
];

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
    const built = await H.buildEdit(alice.w, t3.view, {
      ...edit,
      ...{ kind: 'transaction', payload: null },
    });
    expect(built.records).toHaveLength(1);
    expect(carol3.hk).toBeUndefined();
    expect(opens(built.records[0] as Rec, keysOf(carol3))).toBe(false);
  });

  const edit = { recordId: Y, version: 9, schemaVersion: 1, originEpoch: 1, deleted: false };
  const txn = { kind: 'transaction', payload: { kind: 'transaction', ...usd(1) } };

  it('refuses a hidden edit without HK instead of falling back to EK', async () => {
    const view = { ...e2.view, hk: undefined };
    await refuses('no_hk', () => H.buildEdit(alice.w, view, { ...edit, ...txn }));
  });

  it('refuses a payload of another kind, or a deletion that carries content', async () => {
    for (const bad of [
      { ...edit, ...txn, kind: 'linked_chat' },
      { ...edit, ...txn, payload: null },
      { ...edit, ...txn, deleted: true },
    ])
      await refuses('bad_payload', () => H.buildEdit(alice.w, e2.view, bad));
  });

  it.each(['opening_snapshot', 'linked_chat', 'checkpoint'])(
    'writes %s under EK even for an unknown or pre-join origin',
    async (kind) => {
      for (const originEpoch of [undefined, 0]) {
        const change = { kind, originEpoch, payload: { kind } };
        const built = await H.buildEdit(alice.w, e2.view, { ...edit, ...change });
        expect(open(built.records[0], [e2.t.ek]).payload).toEqual({ kind });
      }
    },
  );

  // EC-99 and the version-1 rule: neither may put a pre-join record under EK.
  it.each([
    ['version 1 is not held', { originEpoch: undefined }],
    ['the re-write is superseded at the join epoch', { originEpoch: 2, superseded: true }],
  ])('writes under HK when %s', async (_, change) => {
    const built = await H.buildEdit(alice.w, e2.view, { ...edit, ...txn, ...change });
    expect(open(built.records[0], [e2.t.hk]).payload).toEqual(txn.payload);
    expect(opens(built.records[0] as Rec, [e2.t.ek])).toBe(false);
  });

  it.each([
    [1, false, 'hk'],
    [2, false, 'ek'],
    [2, true, 'hk'],
    [3, true, 'ek'],
    [undefined, false, 'hk'],
  ] as const)('editKeyClass(origin %s, superseded %s) = %s', (origin, sup, want) => {
    expect(H.editKeyClass(e2.t.state, origin, sup)).toBe(want); // from-join member at 2
    expect(H.editKeyClass(e1.t.state, 0, sup)).toBe('ek'); // none
    expect(H.editKeyClass(e1.t.state, undefined, sup)).toBe('ek');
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
