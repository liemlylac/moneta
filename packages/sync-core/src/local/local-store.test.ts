import type { RecordEnvelope } from '@moneta/crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { localStoreConformance } from './conformance.js';
import { checkCommit, emptySpace, type SpaceData } from './local-store.js';
import { MemoryLocalStore } from './memory-store.js';

localStoreConformance('memory', async () => {
  const store = new MemoryLocalStore();
  return { store, reopen: async () => store };
});

const ID = '01938c2a-0000-7000-8000-0000000000e1';

function space(change: (data: SpaceData) => void): SpaceData {
  const data = emptySpace();
  data.versions.set(ID, { version: 2, authorDeviceId: ID });
  data.counters.set(ID, { devSeq: 2, prevHash: new Uint8Array(32) });
  data.appliedHeads.set(0, { recordId: ID, version: 1, hash: 'a' });
  change(data);
  return data;
}

const check = (change: (data: SpaceData) => void) => () => {
  const none = () => undefined;
  checkCommit(ID, space(none), space(change));
};
const reject = (patch: object) => (d: SpaceData) => {
  const entry = { seq: 1, recordId: null, authorDeviceId: null, reason: 'bad_signature' };
  d.rejected.set('1', { ...entry, receivedAt: 1, ...patch });
};
const version = (n: number) => (d: SpaceData) => {
  d.versions.set(ID, { version: n, authorDeviceId: ID });
};
const counter = (devSeq: number, length: number) => (d: SpaceData) => {
  d.counters.set(ID, { devSeq, prevHash: new Uint8Array(length) });
};
const head =
  (epoch: number, hash: string, version = 1) =>
  (d: SpaceData) => {
    d.appliedHeads.set(epoch, { recordId: ID, version, hash });
  };
const NEW = '01938c2a-0000-7000-8000-0000000000e3';
const newVersion = (d: SpaceData) => {
  d.versions.set(NEW, { version: NaN, authorDeviceId: ID });
};
const newCounter = (d: SpaceData) => {
  d.counters.set(NEW, { devSeq: -1, prevHash: new Uint8Array(32) });
};
const record = { spaceId: ID, recordId: ID } as RecordEnvelope;
const winnerSeq = (d: SpaceData) => {
  const times = { updatedAt: null, deletedAt: null, receivedAt: 1 };
  d.winners.set(ID, { record, seq: -1, state: 'verified', dirty: false, ...times });
};
const deferredSeq = (d: SpaceData) => {
  d.deferred.push({ record, seq: 1.5, receivedAt: 1 });
};
const clear = (key: 'versions' | 'counters' | 'appliedHeads') => (d: SpaceData) => {
  d[key].clear();
};
const field = (key: 'cursor' | 'syncedAt', value: number) => (d: SpaceData) => {
  d[key] = value;
};
const [back, bad] = ['guard_regression', 'malformed'];

describe('checkCommit', () => {
  it('accepts guards that move forward', () => {
    for (const change of [version(3), counter(3, 1), head(1, 'b'), reject({})])
      expect(check(change)).not.toThrow();
  });

  it.each([
    ['removed version', back, clear('versions')],
    ['lower version', back, version(1)],
    ['removed counter', back, clear('counters')],
    ['lower dev_seq', back, counter(1, 32)],
    ['rewritten hash', back, counter(2, 1)],
    ['removed head', back, clear('appliedHeads')],
    ['replaced head', back, head(0, 'b')],
    ['changed head version', back, head(0, 'a', 2)],
    ['NaN record version', bad, newVersion],
    ['negative dev_seq', bad, newCounter],
    ['NaN head version', bad, head(1, 'b', NaN)],
    ['negative winner seq', bad, winnerSeq],
    ['fractional deferred seq', bad, deferredSeq],
    ['negative rejection seq', bad, reject({ seq: -1 })],
    ['negative cursor', bad, field('cursor', -1)],
    ['fractional sync time', bad, field('syncedAt', 1.5)],
    ['server text as record id', bad, reject({ recordId: 'x' })],
    ['server text as author', bad, reject({ authorDeviceId: 'x' })],
    ['free-text reason', bad, reject({ reason: 'no!' })],
  ])('refuses a %s', (_, code, change) => {
    expect(check(change)).toThrow(code);
  });
});

describe('MemoryLocalStore', () => {
  afterEach(() => vi.restoreAllMocks());

  it('refuses bad space ids and surfaces a listener error outside the commit', async () => {
    const queued: (() => void)[] = [];
    vi.spyOn(globalThis, 'queueMicrotask').mockImplementation((job) => queued.push(job));
    const store = new MemoryLocalStore();
    store.subscribe(() => {
      throw new Error('projection failed');
    });
    await expect(store.read('x')).rejects.toThrow('invalid_space');
    await expect(store.transact('x', () => 1)).rejects.toThrow('invalid_space');
    await expect(store.transact(ID, () => 1)).resolves.toBe(1);
    expect((await store.read(ID)).revision).toBe(1);
    expect(queued[0]).toThrow('projection failed');
  });
});
