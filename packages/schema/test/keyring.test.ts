import { expect, it } from 'vitest';
import * as k from '../src/index.js';

type Schema = { safeParse(v: unknown): { success: boolean } };
const pass = (s: Schema, cases: unknown[]) => cases.filter((v) => s.safeParse(v).success);
const fail = (s: Schema, cases: unknown[]) => cases.filter((v) => !s.safeParse(v).success);
const vs = (base: object, patches: object[]) => patches.map((p) => ({ ...base, ...p }));
const bytes = (n: number) => k.toBase64url(new Uint8Array(n).fill(5));
const user = (i: number, serverName = 'a.example') => ({
  userId: `u_abc${String(i + 2)}`,
  serverName,
});
const member = (i: number) => ({ ...user(i), role: 'member' });
const sealed = (i: number, host?: string) => ({
  ...member(i),
  ...user(i, host),
  enc: bytes(32),
  ct: bytes(81),
});
const six = [0, 1, 2, 3, 4, 5];
const epoch = (entries: unknown[], n = 0) => ({ kind: 'epoch', epoch: n, sealed: entries });
const share = (ctLen: number) => ({
  kind: 'key_share',
  ...user(0),
  enc: bytes(32),
  ct: bytes(ctLen),
});
const list = (members: unknown[]) => ({ kind: 'member_list', members });
const grant = { kind: 'membership', action: 'add', ...member(0) };

it('Member accepts historyFrom 0 .. 2^31 - 1 and roles admin and member only', () => {
  const good = vs(member(0), [{ historyFrom: 0 }, { historyFrom: 2 ** 31 - 1 }, { role: 'admin' }]);
  expect(fail(k.Member, good)).toEqual([]);
  const bad = vs(member(0), [{ historyFrom: 2 ** 31 }, { historyFrom: -1 }, { historyFrom: null }]);
  bad.push(
    ...vs(member(0), [{ role: 'owner' }, { extra: 1 }, { userId: 'x' }, { serverName: 'A.COM' }]),
  );
  expect(pass(k.Member, bad)).toEqual([]);
  expect(pass(k.Role, ['admin', 'member', 'owner', ''])).toEqual(['admin', 'member']);
});

it('MembershipPayload accepts every action and rejects bad actions, keys, kinds, no role', () => {
  const good = vs(grant, [
    { action: 'add' },
    { action: 'remove' },
    { action: 'role' },
    { historyFrom: 3 },
  ]);
  expect(fail(k.MembershipPayload, good)).toEqual([]);
  const bad = vs(grant, [{ action: 'ban' }, { extra: 1 }, { kind: 'epoch' }, { role: undefined }]);
  expect(pass(k.MembershipPayload, bad)).toEqual([]);
});

it('SealedEntry accepts enc of 32 and ct of 81 bytes only', () => {
  expect(k.SealedEntry.safeParse(sealed(0)).success).toBe(true);
  const patches = [
    { ct: bytes(80) },
    { ct: bytes(82) },
    { enc: bytes(31) },
    { ct: `${bytes(81)}=` },
    { extra: 1 },
  ];
  expect(pass(k.SealedEntry, vs(sealed(0), patches))).toEqual([]);
});

it('EpochPayload: 1 to 6 users (a userId on two servers is two users), no duplicates, epoch range', () => {
  const good = [
    epoch([sealed(0)]),
    epoch(six.map((i) => sealed(i))),
    epoch([sealed(0), sealed(0, 'b.example')]),
  ];
  expect(fail(k.EpochPayload, [...good, epoch([sealed(0)], 2 ** 31 - 1)])).toEqual([]);

  const seven = [...six.map((i) => sealed(i)), sealed(0, 'b.example')];
  const bad = [epoch([]), epoch(seven), epoch([sealed(0), sealed(1), sealed(0)])];
  for (const n of [2 ** 31, -1, 0.5]) bad.push(epoch([sealed(0)], n));
  expect(pass(k.EpochPayload, bad)).toEqual([]);
});

it('KeySharePayload accepts ct of 20 + 85·n bytes for n >= 1 and rejects other shapes', () => {
  expect(fail(k.KeySharePayload, [105, 20 + 85 * 7].map(share))).toEqual([]);
  const bad = [
    ...[20, 104, 106, 0].map(share),
    ...vs(share(105), [{ enc: bytes(33) }, { extra: 1 }]),
  ];
  expect(pass(k.KeySharePayload, bad)).toEqual([]);
});

it('MemberListPayload accepts one to six members and rejects 0, 7, duplicates, bad roles', () => {
  expect(fail(k.MemberListPayload, [list([member(0)]), list(six.map(member))])).toEqual([]);
  const seven = [...six.map(member), { ...member(0), serverName: 'b.example' }];
  const bad = [list([]), list(seven), list([member(0), member(1), member(0)])];
  expect(pass(k.MemberListPayload, [...bad, list([{ ...member(0), role: 'owner' }])])).toEqual([]);
});

it('KeyringPayload dispatches on kind and rejects unknown kinds and non-objects', () => {
  for (const c of [grant, epoch([sealed(0)]), share(105), list([member(0)])]) {
    expect(k.KeyringPayload.parse(c)).toEqual(c);
  }
  expect(
    pass(k.KeyringPayload, [{ kind: 'checkpoint', floors: {} }, { members: [] }, null, 'epoch']),
  ).toEqual([]);
});
