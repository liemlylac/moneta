import {
  chainLinkOf,
  encryptRecord,
  generateSpaceKey,
  MemoryKeyStore,
  recordHash,
  RecordError,
  stubOf,
} from '@moneta/crypto';
import type { ChainLink, RecordHeader } from '@moneta/crypto';
import { describe, expect, it } from 'vitest';
import { indexLinks } from './chain.js';

const SPACE = '01890a5d-ac96-774b-bcce-b302099a0001';
const OTHER_SPACE = '01890a5d-ac96-774b-bcce-b302099a0009';
const DEVICE = '01890a5d-ac96-774b-bcce-b302099a00d1';
const OTHER_DEVICE = '01890a5d-ac96-774b-bcce-b302099a00d2';

const store = new MemoryKeyStore();
await store.generateSigningKey();
const key = generateSpaceKey();

const hashOf = (l: ChainLink) => recordHash(l, l.nonce, l.ciphertextHash);

// A signed link after `prev`, or the first of a chain.
async function link(prev?: ChainLink, over: Partial<RecordHeader> = {}) {
  const header: RecordHeader = {
    spaceId: SPACE,
    recordId: '01890a5d-ac96-774b-bcce-b302099a0002',
    epoch: 0,
    schemaVersion: 1,
    authorDeviceId: DEVICE,
    version: 1,
    devSeq: prev ? prev.devSeq + 1 : 1,
    prevHash: prev ? hashOf(prev) : new Uint8Array(32),
    ...over,
  };
  const inner = { payload: null, deleted: true, seen: {}, keyringHead: null };
  return chainLinkOf(await encryptRecord(header, inner, key, store));
}

const one = await link();
const two = await link(one);
const three = await link(two);
const fork = await link(one);

const held = (links: ChainLink[], device = DEVICE) =>
  [...(indexLinks(SPACE, links).links.get(device) ?? [])].sort(([a], [b]) => a - b);
const conflicts = (links: ChainLink[]) => indexLinks(SPACE, links).conflicts;
const conflict = (heldLink: ChainLink, offending: ChainLink) => ({
  deviceId: DEVICE,
  held: heldLink,
  offending,
});

describe('indexLinks', () => {
  it('indexes a chain the same in reverse arrival', () => {
    const expected = [
      [1, one],
      [2, two],
      [3, three],
    ];
    for (const order of [
      [one, two, three],
      [three, two, one],
      [three, one, two],
    ]) {
      expect(held(order)).toEqual(expected);
      expect(conflicts(order)).toEqual([]);
    }
  });

  it('takes a row and its stub as one copy', async () => {
    const inner = { payload: null, deleted: true, seen: {}, keyringHead: null };
    const record = await encryptRecord({ ...one }, inner, key, store);
    const row = chainLinkOf(record);
    const { signature: _signature, ...stub } = stubOf(record);
    const index = indexLinks(SPACE, [row, stub, { ...row }]);
    expect(index.conflicts).toEqual([]);
    expect(index.links.get(DEVICE)?.get(1)).toBe(row);
  });

  it('keeps the first of two copies at one devSeq', () => {
    expect(conflicts([one, two, fork])).toEqual([conflict(two, fork)]);
    expect(conflicts([one, fork, two])).toEqual([conflict(fork, two)]);
    expect(held([one, two, fork])[1]).toEqual([2, two]);
  });

  it('reports one offending copy once', () => {
    expect(conflicts([one, two, fork, { ...fork }])).toHaveLength(1);
  });

  it('refuses a wrong predecessor', async () => {
    const stray = await link(one, { prevHash: new Uint8Array(32).fill(5) });
    expect(conflicts([one, stray])).toEqual([conflict(one, stray)]);
    expect(held([one, stray])).toEqual([[1, one]]);
  });

  it('checks the successor when an earlier gap fills', () => {
    // three follows two, so a fork arriving at devSeq 2 afterwards cannot take the hole.
    expect(conflicts([three, fork])).toEqual([conflict(three, fork)]);
    expect(held([three, fork])).toEqual([[3, three]]);
  });

  it('checks both neighbours of a filled gap', async () => {
    const afterFork = await link(fork);
    expect(conflicts([one, afterFork, two])).toEqual([conflict(afterFork, two)]);
    expect(conflicts([one, three, fork])).toEqual([conflict(three, fork)]);
    expect(conflicts([one, afterFork, fork])).toEqual([]);
    expect(conflicts([one, three, two])).toEqual([]);
  });

  it('judges later links against the kept copy only', async () => {
    const afterFork = await link(fork);
    expect(conflicts([one, two, fork, afterFork])).toEqual([
      conflict(two, fork),
      conflict(two, afterFork),
    ]);
  });

  it('keeps devices apart', async () => {
    const other = await link(undefined, { authorDeviceId: OTHER_DEVICE });
    const index = indexLinks(SPACE, [one, other]);
    expect(index.conflicts).toEqual([]);
    expect(index.links.get(OTHER_DEVICE)?.get(1)).toBe(other);
    expect(index.links.get(DEVICE)?.get(1)).toBe(one);
  });

  it('keeps equal device counters of distinct spaces apart', async () => {
    const elsewhere = await link(undefined, { spaceId: OTHER_SPACE });
    expect(conflicts([one])).toEqual([]);
    expect(indexLinks(OTHER_SPACE, [elsewhere]).conflicts).toEqual([]);
    expect(() => indexLinks(SPACE, [one, elsewhere])).toThrow(RecordError);
  });

  it('throws on a first link with a non-zero prevHash', () => {
    const bad = { ...one, prevHash: new Uint8Array(32).fill(1) };
    expect(() => indexLinks(SPACE, [bad])).toThrow(new RecordError('malformed'));
    expect(() => indexLinks(SPACE, [two, bad])).toThrow(new RecordError('malformed'));
  });

  it('leaves a huge gap to integrity accounting', async () => {
    const far = await link(undefined, {
      devSeq: Number.MAX_SAFE_INTEGER,
      prevHash: new Uint8Array(32).fill(9),
    });
    expect(held([one, far])).toEqual([
      [1, one],
      [Number.MAX_SAFE_INTEGER, far],
    ]);
    expect(conflicts([one, far])).toEqual([]);
  });

  it('returns an empty index for no links', () => {
    expect(indexLinks(SPACE, [])).toEqual({ links: new Map(), conflicts: [] });
  });
});
