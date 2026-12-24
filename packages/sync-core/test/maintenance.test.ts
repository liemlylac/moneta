import { chainLinkOf, keyringHeadOf, stubOf } from '@moneta/crypto';
import type { RecordEnvelope, StubRef } from '@moneta/crypto';
import { describe, expect, it } from 'vitest';
import type { Evidence, SpaceData, StoredRecord } from '../src/local/local-store.js';
import { MemoryLocalStore } from '../src/local/memory-store.js';
import { maintainSpace, needsFullResync } from '../src/sync/maintenance.js';
import type { MaintenanceInput } from '../src/sync/maintenance.js';

const DAY = 86_400_000;
const id = (n: number) => `01938c2a-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const SPACE = id(0xe1);
const DEVICE = id(1);
const OTHER_DEVICE = id(2);
const RECORD = id(0xd1);
const NOW = 1000 * DAY;
const OLD = NOW - 90 * DAY - 1;
const EDGE = NOW - 90 * DAY;

interface Shape {
  recordId?: string;
  version?: number;
  devSeq?: number;
  epoch?: number;
  authorDeviceId?: string;
}
function envelope(shape: Shape = {}): RecordEnvelope {
  return {
    spaceId: SPACE,
    recordId: RECORD,
    version: 1,
    devSeq: 1,
    epoch: 1,
    authorDeviceId: DEVICE,
    schemaVersion: 1,
    format: 1,
    prevHash: new Uint8Array(32),
    nonce: new Uint8Array(24),
    ciphertext: new Uint8Array(272).fill(shape.version ?? 1),
    signature: new Uint8Array(64),
    ...shape,
  };
}
const held = (shape: Shape = {}, extra: Partial<StoredRecord> = {}): StoredRecord => ({
  record: envelope(shape),
  seq: 1,
  state: 'verified',
  dirty: false,
  updatedAt: null,
  deletedAt: null,
  receivedAt: OLD,
  ...extra,
});
const stub = (shape: Shape = {}, receivedAt = OLD): Evidence => ({
  kind: 'stub',
  stub: stubOf(envelope(shape)),
  seq: 1,
  receivedAt,
});
const copy = (shape: Shape = {}, receivedAt = OLD): Evidence => ({
  kind: 'record',
  record: envelope(shape),
  seq: 1,
  receivedAt,
});
const ref = (shape: Shape = {}): StubRef => ({
  recordId: RECORD,
  version: 1,
  authorDeviceId: DEVICE,
  devSeq: 1,
  ...shape,
});
const rejection = (receivedAt: number) => ({
  seq: 1,
  recordId: null,
  authorDeviceId: null,
  reason: 'malformed',
  receivedAt,
});

async function storeWith(fill: (draft: SpaceData) => void) {
  const store = new MemoryLocalStore();
  await store.transact(SPACE, (draft) => {
    draft.cursor = 10;
    draft.syncedAt = NOW;
    draft.appliedHeads.set(1, { recordId: id(9), version: 1, hash: 'head' });
    fill(draft);
  });
  return store;
}
const hashOf = (record: RecordEnvelope) => keyringHeadOf(chainLinkOf(record)).hash;
const inner = { payload: null, deleted: true, seen: {}, keyringHead: null };
const tombstoneOf = (winner: StoredRecord, verifiedAt = OLD) => ({
  hash: hashOf(winner.record),
  verifiedAt,
  inner,
});

type Overrides = Partial<Omit<MaintenanceInput, 'assessment'>> & {
  assessment?: Partial<MaintenanceInput['assessment']>;
};
function input(overrides: Overrides = {}): MaintenanceInput {
  const { assessment, ...rest } = overrides;
  return {
    spaceId: SPACE,
    revision: 1,
    now: NOW,
    tombstones: [],
    pinnedRecordIds: new Set(),
    ...rest,
    assessment: {
      floors: { [DEVICE]: 100 },
      missing: [],
      missingKeyringHeads: [],
      badgedStubs: [],
      equivocating: [],
      ...assessment,
    },
  };
}
async function run(fill: (draft: SpaceData) => void, overrides: Overrides = {}) {
  const store = await storeWith(fill);
  const result = await maintainSpace(store, input(overrides));
  return { result, data: await store.read(SPACE) };
}
// A live row at version 2 above its superseded version 1.
const live = (stubShape: Shape = {}, receivedAt = OLD) => {
  return (d: SpaceData) => {
    d.winners.set(RECORD, held({ version: 2, devSeq: 2 }));
    d.evidence.push(stub(stubShape, receivedAt));
  };
};

describe('needsFullResync', () => {
  it('is stale only past 90 days, or with a cursor that was never timed', () => {
    expect(needsFullResync(0, null, NOW)).toBe(false);
    expect(needsFullResync(1, null, NOW)).toBe(true);
    expect(needsFullResync(1, null, DAY)).toBe(true);
    expect(needsFullResync(1, EDGE, NOW)).toBe(false);
    expect(needsFullResync(1, OLD, NOW)).toBe(true);
    expect(needsFullResync(1, NOW + DAY, NOW)).toBe(false);
  });

  it('takes no server head', () => {
    const args: Parameters<typeof needsFullResync> = [1, OLD, NOW];
    // @ts-expect-error a head the server advertises is not an input
    const withHead: Parameters<typeof needsFullResync> = [1, OLD, NOW, 1];
    expect([args.length, withHead.length]).toEqual([3, 4]);
  });
});

describe('W6', () => {
  const pending = (receivedAt: number, epoch = 0, state: StoredRecord['state'] = 'pending_key') => {
    return (d: SpaceData) => d.winners.set(RECORD, held({ epoch }, { state, receivedAt }));
  };
  const week = NOW - 7 * DAY;

  it('needs a pending_key record older than seven days under an earlier epoch', async () => {
    expect((await run(pending(week - 1))).result.w6Warning).toEqual({
      code: 'W6',
      spaceId: SPACE,
      count: 1,
      recordIds: [RECORD],
    });
    expect((await run(pending(week))).result.w6Warning).toBeUndefined();
    expect((await run(pending(week - 1, 1))).result.w6Warning).toBeUndefined();
    expect((await run(pending(week - 1, 0, 'hidden'))).result.w6Warning).toBeUndefined();
  });

  it('needs an applied epoch and never removes the record', async () => {
    const store = new MemoryLocalStore();
    await store.transact(SPACE, pending(OLD));
    const result = await maintainSpace(store, input());
    expect(result.w6Warning).toBeUndefined();
    expect((await store.read(SPACE)).winners.size).toBe(1);
  });

  it('counts from the local clock even when a resync is due', async () => {
    const { result } = await run((d) => {
      d.syncedAt = OLD;
      pending(OLD)(d);
    });
    expect(result.fullResyncNeeded).toBe(true);
    expect(result.w6Warning).toMatchObject({ count: 1 });
  });
});

describe('rejected metadata', () => {
  const month = NOW - 30 * DAY;
  const two = (d: SpaceData) => {
    d.rejected.set('old', rejection(month - 1));
    d.rejected.set('edge', rejection(month));
  };

  it('expires after 30 days', async () => {
    const { result, data } = await run(two);
    expect([...data.rejected.keys()]).toEqual(['edge']);
    expect(result.expiredRejectionCount).toBe(1);
  });

  it.each([
    ['the clock jumped forward since the last sync', { now: NOW + 80 * DAY }, NOW - DAY],
    ['a resync is due', { now: NOW + 91 * DAY }, NOW],
    ['the clock went back', { now: month - 2 * DAY }, NOW],
    ['nothing was ever synced', {}, null],
  ])('keeps everything when %s', async (_, overrides, syncedAt) => {
    const { data } = await run((d) => {
      d.syncedAt = syncedAt;
      if (syncedAt === null) d.cursor = 0;
      two(d);
    }, overrides);
    expect(data.rejected.size).toBe(2);
  });
});

describe('superseded stubs', () => {
  it('reclaims an old stub at or below its floor and keeps the live row', async () => {
    // Above the floor, version 2 still needs the stub of version 1.
    const needed = await run(live(), { assessment: { floors: { [DEVICE]: 1 } } });
    expect(needed.data.evidence).toHaveLength(1);
    expect(needed.result.reclaimedStubCount).toBe(0);

    const covered = await run(live(), { assessment: { floors: { [DEVICE]: 2 } } });
    expect(covered.data.evidence).toHaveLength(0);
    expect(covered.data.winners.size).toBe(1);
    expect(covered.result).toEqual({
      fullResyncNeeded: false,
      w6Warning: undefined,
      reclaimedRecordIds: [],
      reclaimedStubCount: 1,
      expiredRejectionCount: 0,
    });
  });

  // An LWW loser at version 1: its removal exposes nothing.
  const loser = (shape: Shape = {}, receivedAt = OLD) => {
    return (d: SpaceData) => {
      d.winners.set(RECORD, held({ devSeq: 3, authorDeviceId: DEVICE }));
      d.evidence.push(stub({ authorDeviceId: OTHER_DEVICE, ...shape }, receivedAt));
    };
  };
  const floors = { [DEVICE]: 100, [OTHER_DEVICE]: 1 };
  const kept = async (fill: (d: SpaceData) => void, overrides: Overrides = {}) => {
    const { data } = await run(fill, { assessment: { floors }, ...overrides });
    return data.evidence.length;
  };

  it('reclaims a covered loser, also without a live row', async () => {
    expect(await kept(loser())).toBe(0);
    const orphan = (d: SpaceData) => d.evidence.push(stub());
    expect(await kept(orphan, { assessment: { badgedStubs: [ref()] } })).toBe(0);
  });

  it.each<[string, (d: SpaceData) => void, Overrides]>([
    ['exactly 90 days old', loser({}, EDGE), {}],
    ['above its floor', loser({ devSeq: 2 }), {}],
    ['without any checkpoint floor', loser(), { assessment: { floors: {} } }],
    ['covered only by another device', loser(), { assessment: { floors: { [DEVICE]: 100 } } }],
    ['of an epoch not yet applied', loser({ epoch: 2 }), {}],
    [
      'of an equivocating device',
      loser(),
      { assessment: { floors, equivocating: [OTHER_DEVICE] } },
    ],
    ['pinned for replay', loser(), { pinnedRecordIds: new Set([RECORD]) }],
    ['older than a clock that jumped', loser({}, NOW - DAY), { now: NOW + 89 * DAY }],
    ['stale with its cursor', loser(), { now: NOW + 91 * DAY }],
  ])('keeps a stub %s', async (_, fill, overrides) => {
    expect(await kept(fill, overrides)).toBe(1);
  });

  it('keeps the stubs of a record with an unsent or held-back copy', async () => {
    const record = envelope({ version: 3 });
    const queued = (d: SpaceData) => {
      loser()(d);
      d.queue.push({
        record,
        deleted: false,
        batchId: null,
        queuedAt: OLD,
        attempts: 0,
        notBefore: 0,
        redoneAt: [],
        receipt: null,
      });
    };
    const deferred = (d: SpaceData) => {
      loser()(d);
      d.deferred.push({ record, seq: 2, receivedAt: OLD });
    };
    for (const fill of [queued, deferred]) expect(await kept(fill)).toBe(1);
    const { data } = await run(queued);
    expect(data.queue).toHaveLength(1);
  });

  it('keeps prior verified copies of a live record', async () => {
    const { data } = await run(
      (d) => {
        d.winners.set(RECORD, held({ version: 2, devSeq: 2 }));
        d.evidence.push(copy(), stub({ authorDeviceId: OTHER_DEVICE }));
      },
      { assessment: { floors } },
    );
    expect(data.evidence.map((e) => e.kind)).toEqual(['record']);
  });

  const top = (d: SpaceData) => {
    d.winners.set(RECORD, held());
    d.evidence.push(stub({ version: 2, devSeq: 2 }));
  };

  it('keeps a stub on top unless the assessment badged it, then retains the badge', async () => {
    expect((await run(top)).data.evidence).toHaveLength(1);
    const badge = ref({ version: 2, devSeq: 2 });
    for (const already of [false, true]) {
      const { data } = await run(
        (d) => {
          top(d);
          if (already) d.badges.push(badge);
        },
        { assessment: { badgedStubs: [badge] } },
      );
      expect(data.evidence).toHaveLength(0);
      expect(data.badges).toEqual([badge]);
    }
  });

  it('keeps a stub whose removal would lay an older one on top', async () => {
    const { data } = await run(
      (d) => {
        d.evidence.push(stub({}, NOW), stub({ version: 2, devSeq: 2 }));
      },
      { assessment: { badgedStubs: [ref({ version: 2, devSeq: 2 })] } },
    );
    expect(data.evidence).toHaveLength(2);
    expect(data.badges).toEqual([]);
  });
});

describe('tombstones', () => {
  const winner = held({ version: 2, devSeq: 2 }, { deletedAt: 1 });
  const deleted = (row = winner) => {
    return (d: SpaceData) => {
      d.winners.set(RECORD, row);
      d.evidence.push(stub(), copy());
    };
  };
  const listed = { tombstones: [tombstoneOf(winner)] };

  it('reclaims the whole record and leaves the rollback guard', async () => {
    const { result, data } = await run(deleted(), listed);
    expect(result.reclaimedRecordIds).toEqual([RECORD]);
    expect(result.reclaimedStubCount).toBe(1);
    expect(data.winners.size).toBe(0);
    expect(data.evidence).toEqual([]);
    expect(data.versions.get(RECORD)).toEqual({ version: 2, authorDeviceId: DEVICE });
  });

  it.each([
    [1, { version: 2, authorDeviceId: DEVICE }],
    [3, { version: 3, authorDeviceId: OTHER_DEVICE }],
  ])('moves a guard at version %d only forward', async (version, guard) => {
    const { data } = await run((d) => {
      deleted()(d);
      d.versions.set(RECORD, { version, authorDeviceId: OTHER_DEVICE });
    }, listed);
    expect(data.versions.get(RECORD)).toEqual(guard);
  });

  it('leaves counters, applied heads, the queue of others and the cursor alone', async () => {
    const counter = { devSeq: 5, prevHash: new Uint8Array(32) };
    const { data } = await run((d) => {
      deleted()(d);
      d.counters.set(DEVICE, counter);
    }, listed);
    expect(data.counters.get(DEVICE)).toEqual(counter);
    expect([data.cursor, data.syncedAt, data.appliedHeads.size]).toEqual([10, NOW, 1]);
  });

  it('never trusts the server delete hint', async () => {
    const { data } = await run(deleted(held({ version: 2, devSeq: 2 }, { deletedAt: 1 })));
    expect(data.winners.size).toBe(1);
  });

  const survivor = (row: StoredRecord): [(d: SpaceData) => void, Overrides] => [
    deleted(row),
    { tombstones: [tombstoneOf(row)] },
  ];
  const shape = { version: 2, devSeq: 2 };
  it.each<[string, (d: SpaceData) => void, Overrides]>([
    ['not verified', ...survivor(held(shape, { state: 'pending_key' }))],
    ['dirty', ...survivor(held(shape, { dirty: true }))],
    ['never stored by the server', ...survivor(held(shape, { seq: null }))],
    ['received 90 days ago', ...survivor(held(shape, { receivedAt: EDGE }))],
    ['above its floor', ...survivor(held({ version: 2, devSeq: 101 }))],
    ['verified 90 days ago', deleted(), { tombstones: [tombstoneOf(winner, EDGE)] }],
    ['another copy than the verified one', deleted(), { tombstones: [tombstoneOf(held())] }],
    ['without a checkpoint', deleted(), { ...listed, assessment: { floors: {} } }],
    [
      'the space has a dev_seq gap',
      deleted(),
      { ...listed, assessment: { missing: [{ deviceId: OTHER_DEVICE, from: 1, to: 1 }] } },
    ],
    [
      'the space misses a keyring head',
      deleted(),
      {
        ...listed,
        assessment: { missingKeyringHeads: [{ recordId: id(8), version: 1, hash: 'h' }] },
      },
    ],
    ['pinned for replay', deleted(), { ...listed, pinnedRecordIds: new Set([RECORD]) }],
  ])('keeps a tombstone that is %s', async (_, fill, overrides) => {
    const { result, data } = await run(fill, overrides);
    expect(data.winners.size).toBe(1);
    expect(result.reclaimedRecordIds).toEqual([]);
  });

  it('keeps the row while one of its copies is still young', async () => {
    const { data } = await run((d) => {
      deleted()(d);
      d.evidence.push(copy({ authorDeviceId: OTHER_DEVICE }, NOW));
    }, listed);
    expect(data.winners.size).toBe(1);
    expect(data.evidence.map((e) => e.kind)).toEqual(['record', 'record']);
  });

  it('keeps a record under a stub on top that was not badged', async () => {
    const fill = (d: SpaceData) => {
      d.winners.set(RECORD, winner);
      d.evidence.push(stub(), stub({ version: 3, devSeq: 3 }));
    };
    expect((await run(fill, listed)).data.winners.size).toBe(1);
    const badge = ref({ version: 3, devSeq: 3 });
    const badged = await run(fill, { ...listed, assessment: { badgedStubs: [badge] } });
    expect(badged.data.winners.size).toBe(0);
    expect(badged.data.badges).toEqual([badge]);
  });
});

describe('failure', () => {
  const fill = (d: SpaceData) => {
    d.evidence.push(stub());
    d.rejected.set('old', rejection(OLD));
  };
  const badged = { badgedStubs: [ref()] };

  it.each<[string, Overrides]>([
    [
      'a live inner',
      {
        tombstones: [{ hash: 'h', verifiedAt: 0, inner: { ...inner, deleted: false, payload: 1 } }],
      },
    ],
    ['an unparsed inner', { tombstones: [{ hash: 'h', verifiedAt: 0, inner: {} }] }],
    ['a bad verification time', { tombstones: [{ hash: 'h', verifiedAt: -1, inner }] }],
    ['a bad clock', { now: Number.NaN }],
    ['a bad floor', { assessment: { ...badged, floors: { [DEVICE]: 1.5 } } }],
    ['a floor for no device', { assessment: { ...badged, floors: { nobody: 1 } } }],
    ['a stale assessment', { revision: 0, assessment: badged }],
  ])('rejects %s and changes nothing', async (_, overrides) => {
    const store = await storeWith(fill);
    const before = await store.read(SPACE);
    await expect(maintainSpace(store, input(overrides))).rejects.toThrow();
    expect(await store.read(SPACE)).toEqual(before);
  });

  it('rolls back what it had already reclaimed', async () => {
    const store = await storeWith((d) => {
      fill(d);
      d.evidence.push(stub({ recordId: id(0xd2), version: 0 }));
    });
    const before = await store.read(SPACE);
    await expect(maintainSpace(store, input({ assessment: badged }))).rejects.toThrow();
    expect(await store.read(SPACE)).toEqual(before);
  });
});
