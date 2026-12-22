import { expect, it } from 'vitest';
import { CheckpointPayload, KeyringHead, RecordInner, Seen, toBase64url } from '../src/index.js';

type Schema = { safeParse(v: unknown): { success: boolean } };
const D1 = '01890a5d-ac96-774b-bcce-b302000000a1';
const D2 = '01890a5d-ac96-774b-bcce-b302000000b1';
const hash = (n: number) => toBase64url(new Uint8Array(n));
const head = { recordId: D1, version: 1, hash: hash(32) };
const inner = { payload: { a: 1 }, deleted: false, seen: { [D1]: 3 }, keyringHead: head };
const pass = (s: Schema, cases: unknown[]) => cases.filter((v) => s.safeParse(v).success);
const fail = (s: Schema, cases: unknown[]) => cases.filter((v) => !s.safeParse(v).success);
const vs = (base: object, patches: object[]) => patches.map((p) => ({ ...base, ...p }));
const without = (o: object, key: string) =>
  Object.fromEntries(Object.entries(o).filter(([k]) => k !== key));

it('Seen: positive counters, 31 devices, no non-UUID or uppercase key, no 0 / float / unsafe', () => {
  expect(Seen.parse({ [D1]: 1, [D2]: 2 ** 53 - 1 })).toEqual({ [D1]: 1, [D2]: 2 ** 53 - 1 });
  const ids = Array.from({ length: 31 }, (_, i) => `${D1.slice(0, -4)}${String(1000 + i)}`);
  expect(fail(Seen, [{}, Object.fromEntries(ids.map((id) => [id, 1]))])).toEqual([]);

  const bad = [
    { x: 1 },
    { [D1.toUpperCase()]: 1 },
    { [D1]: 0 },
    { [D1]: 1.5 },
    { [D1]: '1' },
    { [D1]: 2 ** 53 },
  ];
  expect(pass(Seen, bad)).toEqual([]);
});

it('KeyringHead accepts versions 1 and 2^31 - 1 and rejects every other shape', () => {
  expect(fail(KeyringHead, vs(head, [{}, { version: 2 ** 31 - 1 }]))).toEqual([]);
  const patches = [
    { hash: hash(31) },
    { hash: hash(33) },
    { extra: 1 },
    { version: 0 },
    { version: 2 ** 31 },
  ];
  const bad = [
    ...vs(head, [...patches, { version: 1.5 }, { recordId: 'x' }]),
    without(head, 'hash'),
  ];
  expect(pass(KeyringHead, bad)).toEqual([]);
});

it('RecordInner accepts live records with a non-null payload, and a null-payload deletion', () => {
  expect(RecordInner.parse(inner)).toEqual(inner);
  const patches = [0, false, '', [], {}, 'x'].map((payload) => ({ payload }));
  const good = vs(inner, [...patches, { keyringHead: null }, { payload: null, deleted: true }]);
  expect(fail(RecordInner, good)).toEqual([]);
});

it('RecordInner rejects a deletion with a payload, null on a live record, and bad shapes', () => {
  const patches = [
    { deleted: true },
    { payload: null },
    { extra: 1 },
    { payload: undefined },
    { deleted: 0 },
  ];
  const bad = vs(inner, [...patches, { seen: { x: 1 } }, { keyringHead: { ...head, version: 0 } }]);
  for (const key of ['payload', 'seen', 'keyringHead']) bad.push(without(inner, key));
  expect(pass(RecordInner, bad)).toEqual([]);
});

it('CheckpointPayload: floors of device ids to dev_seq >= 1; no bad floors, keys or kind', () => {
  const good = { kind: 'checkpoint', floors: { [D1]: 4, [D2]: 1 } };
  expect(CheckpointPayload.parse(good)).toEqual(good);
  expect(fail(CheckpointPayload, vs(good, [{ floors: {} }]))).toEqual([]);

  const base = { kind: 'checkpoint', floors: {} };
  const floors = [{ x: 1 }, { [D1]: 0 }, { [D1]: 2.5 }, undefined].map((f) => ({ floors: f }));
  expect(pass(CheckpointPayload, vs(base, [...floors, { extra: 1 }, { kind: 'epoch' }]))).toEqual(
    [],
  );
});
