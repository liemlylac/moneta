import { keyringHeadOf, memberKey, RecordError, recordHash } from '@moneta/crypto';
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
  expect(assess(held, [], { removed: true })).toMatchObject({
    incomplete: false,
    warnings: [{ code: 'W5', badgeOnly: true, deviceIds: [a] }],
  });
  expect(assess(held, [], { revoked: true }).warnings).toMatchObject([{ badgeOnly: false }]);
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
  expect(active.floors).toEqual({ [b]: 1 });
  expect(active).toMatchObject({
    incomplete: true,
    warnings: [{ code: 'W5', badgeOnly: false, stubOnTop: true, deviceIds: [a] }],
  });
  expect(run({ removed: true }).floors).toEqual({ [b]: 1 });
  expect(run({ removed: true })).toMatchObject({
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
    complete: true,
    incomplete: false,
    warnings: [{ code: 'W5', badgeOnly: true, deviceIds: [a], recordIds: [id(4)] }],
  });
});

it('rejects foreign held evidence and counts the link of a record with a malformed inner', () => {
  const entry = row(id(3));
  expect(() => assess([{ ...entry, link: { ...entry.link, spaceId: id(9) } }])).toThrow(
    RecordError,
  );
  const invalid = opened(entry, {}, { seen: { [a]: 0 } });
  const { link } = entry;
  const next = row(id(4), a, 2);
  next.link.prevHash = new Uint8Array(recordHash(link, link.nonce, link.ciphertextHash));
  expect(assess([invalid, next])).toMatchObject({
    missing: [],
    newestEpoch: 1,
    incomplete: false,
    warnings: [],
  });
});

const checkpointBy = (author: string, floors: Record<string, number>, devSeq = 1) =>
  opened(row(id(8), author, devSeq), { kind: 'checkpoint', floors });

it('excuses a gap below a verified floor', () => {
  const checkpoint = checkpointBy(b, { [a]: 2 });
  expect(assess([row(id(3), a, 3), checkpoint], [checkpoint.link])).toMatchObject({
    missing: [],
    complete: true,
    warnings: [],
  });
});

it('ignores the floors of removed devices and of checkpoints from unknown or foreign sources', () => {
  const mixed = checkpointBy(b, { [a]: 2, [b]: 1 });
  expect(assess([mixed], [mixed.link], { removed: true }).floors).toEqual({ [b]: 1 });
  const unknown = checkpointBy(id(5), { [b]: 1 });
  expect(assess([unknown], [unknown.link]).floors).toEqual({});
  expect(assess([mixed], [{ ...mixed.link, spaceId: id(9) }]).floors).toEqual({});
});

it('badges a removed user’s device above a gap and as the referrer of another device’s gap', () => {
  const badge = [{ code: 'W5', badgeOnly: true, deviceIds: [a], recordIds: [id(3)] }];
  expect(assess([row(id(3), a, 2)], [], { removed: true })).toMatchObject({
    incomplete: false,
    warnings: badge,
  });
  const referrer = opened(row(id(3)), {}, { seen: { [b]: 1 } });
  expect(assess([referrer], [], { removed: true })).toMatchObject({
    incomplete: false,
    warnings: badge,
  });
});

it('badges a removed user’s device that names an unsupported version as its keyring head', () => {
  const inflated = row(id(3), b, 1, 2);
  const sealed = { ...bob, role: 'member', enc: 'A'.repeat(43), ct: 'A'.repeat(108) };
  const epoch = opened(inflated, { kind: 'epoch', epoch: 1, sealed: [sealed] });
  const head = keyringHeadOf(inflated.link);
  const referrer = opened(row(id(4)), {}, { keyringHead: head });
  const result = assess([epoch, referrer], [], { removed: true });
  expect(result.missingKeyringHeads).toEqual([head]);
  expect(result.warnings).toContainEqual(
    expect.objectContaining({ code: 'W5', badgeOnly: true, deviceIds: [a], recordIds: [id(4)] }),
  );
});

it('names every record above the first of several gaps', () => {
  expect(assess([row(id(3), a, 3), row(id(4), a, 5)]).warnings).toMatchObject([
    { code: 'W5', recordIds: [id(3), id(4)] },
  ]);
});

it('shows one W5 for a device with both a badge and a banner cause', () => {
  const held = [{ ...row(id(3), a, 2), stub: true }];
  expect(assess(held, [], { revoked: true }).warnings).toMatchObject([
    { code: 'W5', badgeOnly: false, deviceIds: [a] },
  ]);
  expect(assess(held, [], { revoked: true, full: false }).warnings).toMatchObject([
    { code: 'W5', badgeOnly: true, deviceIds: [a] },
  ]);
});

it('names the held records of a conflict that only the space assessment finds', () => {
  const fork = assess([row(id(3)), row(id(4))]);
  expect(fork.equivocating).toEqual([a]);
  expect(fork.warnings).toEqual([
    { code: 'W9', spaceId, userId: alice.userId, deviceIds: [a], recordIds: [id(3), id(4)] },
  ]);
  const broken = row(id(4), a, 2);
  expect(assess([row(id(3)), broken]).warnings).toMatchObject([
    { code: 'W9', recordIds: [id(3), id(4)] },
  ]);
});

it('reports a supplied conflict and requires its device to be a known author', () => {
  const conflict = (deviceId: string) => ({
    deviceId,
    held: row(id(3), deviceId).link,
    offending: row(id(4), deviceId).link,
  });
  const run = (deviceId: string) =>
    assessHeldSpace(
      { spaceId, held: [], conflicts: [conflict(deviceId)] },
      [],
      { authors, members },
      new Set(),
      true,
    );
  expect(run(a)).toMatchObject({
    equivocating: [a],
    warnings: [{ code: 'W9', recordIds: [id(3), id(4)] }],
  });
  expect(() => run(id(5))).toThrow(RecordError);
});
