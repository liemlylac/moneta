import { keyringHeadOf, memberKey, RecordError } from '@moneta/crypto';
import type { ChainLink, RecordInner } from '@moneta/crypto';
import { expect, it } from 'vitest';
import { assessHeldSpace } from '../src/sync/integrity.js';

const id = (n: number) => `01890a5d-ac96-774b-bcce-b302099a${n.toString(16).padStart(4, '0')}`;
const spaceId = id(0);
const a = id(1);
const b = id(2);
const alice = { userId: 'u_alice', serverName: 'a.example' };
const bob = { userId: 'u_bob', serverName: 'a.example' };
const authors = new Map([
  [a, alice],
  [b, bob],
]);
const members = new Set([memberKey(alice), memberKey(bob)]);

function row(recordId: string, authorDeviceId = a, devSeq = 1, version = 1) {
  const header = { spaceId, recordId, authorDeviceId, devSeq, version, schemaVersion: 1, epoch: 1 };
  return {
    stub: false,
    link: {
      ...header,
      format: 1,
      prevHash: new Uint8Array(32),
      nonce: new Uint8Array(24),
      ciphertextHash: new Uint8Array(32),
    },
  };
}

function opened(entry: ReturnType<typeof row>, payload: unknown, refs: Partial<RecordInner> = {}) {
  return { ...entry, inner: { payload, deleted: false, keyringHead: null, seen: {}, ...refs } };
}

const assess = (
  held: Parameters<typeof assessHeldSpace>[0]['held'],
  checkpoints: ChainLink[] = [],
  options: { removed?: boolean; revoked?: boolean; full?: boolean } = {},
) =>
  assessHeldSpace(
    { spaceId, held, conflicts: [] },
    checkpoints,
    {
      authors,
      members: options.removed ? new Set([memberKey(bob)]) : members,
    },
    new Set(options.revoked ? [a] : []),
    options.full ?? true,
  );

it('defers W5 until full resync and reports unsupported versions even after removal', () => {
  const held = [row(id(3), a, 1, 2)];
  expect(assess(held, [], { full: false })).toMatchObject({
    incomplete: true,
    balancesUnconfirmed: true,
    inflated: [{ recordId: id(3), version: 2 }],
    warnings: [],
  });
  expect(assess(held, [], { removed: true }).warnings).toMatchObject([{ badgeOnly: false }]);
});

it('uses only the floors of verified, opened checkpoints from active member devices', () => {
  const good = opened(row(id(3)), { kind: 'checkpoint', floors: { [b]: 2 } });
  const bad = opened(row(id(4), b, 3), { kind: 'checkpoint', floors: { [b]: 3, [a]: -1 } });
  expect(assess([good, bad], [good.link, bad.link]).floors).toEqual({ [b]: 2 });
  expect(assess([good, bad], [bad.link]).floors).toEqual({});
  expect(assess([bad], [good.link]).floors).toEqual({});
  expect(assess([{ ...good, stub: true }, bad], [good.link]).floors).toEqual({});
  expect(assess([good, bad], [good.link], { revoked: true }).floors).toEqual({});
  expect(assess([good, bad], [good.link], { removed: true }).floors).toEqual({});
});

it('rejects only the passing floor and recomputes stub badges after re-addition', () => {
  const stub = { ...row(id(3)), stub: true };
  const checkpoint = opened(row(id(4), b), { kind: 'checkpoint', floors: { [a]: 1, [b]: 1 } });
  const run = (options: Parameters<typeof assess>[2]) =>
    assess([stub, checkpoint], [checkpoint.link], options);
  const active = run({});
  expect(active).toMatchObject({
    floors: { [b]: 1 },
    incomplete: true,
    warnings: [{ code: 'W5', badgeOnly: false, stubOnTop: true, deviceIds: [a] }],
  });
  expect(run({ removed: true })).toMatchObject({
    floors: { [b]: 1 },
    incomplete: false,
    balancesUnconfirmed: false,
    warnings: [{ code: 'W5', badgeOnly: true, stubOnTop: true, deviceIds: [a] }],
  });
  expect(run({ revoked: true })).toMatchObject({ floors: { [a]: 1, [b]: 1 }, incomplete: false });
  expect(run({})).toEqual(active);
});

it('retains a revoked member device’s rule-4 head warning and badges it on removal', () => {
  const other = opened(row(id(3), b), { kind: 'checkpoint', floors: {} });
  const head = keyringHeadOf(other.link);
  const referrer = opened(row(id(4)), {}, { keyringHead: head });
  const held = [other, referrer];
  expect(assess(held, [], { revoked: true })).toMatchObject({
    missingKeyringHeads: [head],
    warnings: [{ code: 'W5', badgeOnly: false, deviceIds: [a], recordIds: [id(4)] }],
  });
  expect(assess(held, [], { removed: true })).toMatchObject({
    incomplete: false,
    warnings: [{ code: 'W5', badgeOnly: true, deviceIds: [a] }],
  });
  const sealed = { ...bob, role: 'member', enc: 'A'.repeat(43), ct: 'A'.repeat(108) };
  const epoch = opened(other, { kind: 'epoch', epoch: 1, sealed: [sealed] });
  expect(assess([epoch, referrer]).missingKeyringHeads).toEqual([]);
  const wrong = opened(referrer, {}, { keyringHead: { ...head, version: 2 } });
  expect(assess([epoch, wrong]).missingKeyringHeads).toEqual([wrong.inner.keyringHead]);
});

it('attributes the gap in a closing checkpoint to the removed target', () => {
  const closing = opened(row(id(4), b), { kind: 'checkpoint', floors: {} }, { seen: { [a]: 2 } });
  expect(assess([closing], [closing.link], { removed: true })).toMatchObject({
    missing: [{ deviceId: a, from: 1, to: 2 }],
    incomplete: false,
    warnings: [{ code: 'W5', badgeOnly: true, deviceIds: [a], recordIds: [id(4)] }],
  });
});

it('rejects foreign held evidence and leaves malformed opened inners out of accounting', () => {
  const entry = row(id(3));
  expect(() => assess([{ ...entry, link: { ...entry.link, spaceId: id(9) } }])).toThrow(
    RecordError,
  );
  const invalid = opened(entry, {}, { seen: { [a]: 0 } });
  expect(assess([invalid], [entry.link]).newestEpoch).toBe(0);
});
