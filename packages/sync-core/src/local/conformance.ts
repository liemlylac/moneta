import type { RecordEnvelope, StubEnvelope } from '@moneta/crypto';
import { describe, expect, it } from 'vitest';
import { signedKey, emptySpace, type Change, type LocalStore } from './local-store.js';
import type { SpaceData, StoredRecord } from './local-store.js';

export interface StoreUnderTest {
  store: LocalStore;
  reopen: () => Promise<LocalStore>; // the same durable data through a new instance
}
const SPACE = '01938c2a-0000-7000-8000-0000000000e1';
const OTHER = '01938c2a-0000-7000-8000-0000000000e2';
const RECORD = '01938c2a-0000-7000-8000-0000000000d1';
const DEVICE = '01938c2a-0000-7000-8000-000000000001';
const bytes = (fill: number, length = 32) => new Uint8Array(length).fill(fill);
function envelope(spaceId = SPACE, version = 1, n = 0): RecordEnvelope {
  return {
    ...{ spaceId, recordId: RECORD, epoch: 0, schemaVersion: 1, format: 1, version },
    ...{ authorDeviceId: DEVICE, devSeq: version, prevHash: bytes(version) },
    ...{ nonce: bytes(2, 24), ciphertext: bytes(3 + n, 272), signature: bytes(4, 64) },
  };
}
function stub(spaceId: string, n = 0): StubEnvelope {
  const { ciphertext: _, ...rest } = envelope(spaceId, 1, n);
  return { ...rest, ciphertextHash: bytes(8 + n) };
}

// `n` makes a second space differ in every value while keeping the same ids.
function fill(draft: SpaceData, spaceId = SPACE, n = 0): void {
  const record = envelope(spaceId, 1, n);
  const at = 5 + n;
  const times = { updatedAt: null, deletedAt: null, receivedAt: at };
  draft.cursor = 7 + n;
  draft.syncedAt = at;
  draft.winners.set(RECORD, { record, seq: null, state: 'verified', dirty: true, ...times });
  draft.evidence.push(
    { kind: 'record', record, seq: 6 + n, receivedAt: at },
    { kind: 'stub', stub: stub(spaceId, n), seq: 7 + n, receivedAt: at },
  );
  draft.deferred.push({ record: envelope(spaceId, 3, n), seq: 8 + n, receivedAt: at });
  draft.versions.set(RECORD, { version: 2 + n, authorDeviceId: DEVICE });
  const nothing = { seq: null, recordId: null, authorDeviceId: null };
  draft.rejected.set('page-1:0', { ...nothing, reason: 'malformed', receivedAt: at });
  draft.appliedHeads.set(0, { recordId: RECORD, version: 1, hash: `h${String(n)}` });
  draft.counters.set(DEVICE, { devSeq: 2 + n, prevHash: bytes(9 + n) });
  for (const version of [1, 2])
    draft.queue.push({
      ...{ record: envelope(spaceId, version, n), deleted: false, batchId: null, queuedAt: at },
      ...{ attempts: 0, notBefore: 0, redoneAt: [], receipt: null },
    });
  draft.badges.push({ recordId: RECORD, version: 1, authorDeviceId: DEVICE, devSeq: 1 + n });
}
const filled = (spaceId = SPACE, n = 0): SpaceData => {
  const data = emptySpace();
  fill(data, spaceId, n);
  return { ...data, revision: 1 };
};

const winner = (d: SpaceData) => d.winners.get(RECORD) as StoredRecord;
function scramble(d: SpaceData): void {
  d.cursor = 99;
  winner(d).state = 'hidden';
  winner(d).record.ciphertext.fill(0);
  d.evidence.length = 0;
  d.deferred.length = 0;
  d.queue.pop();
}
const foreign = { seq: 1, receivedAt: 1 };
const failures: [string, (d: SpaceData) => unknown, RegExp | ErrorConstructor][] = [
  ['a throwing callback', () => JSON.parse('{') as unknown, SyntaxError],
  ['an async callback', () => Promise.resolve(), /async_callback/],
  ['a misfiled winner', (d) => d.winners.set(OTHER, winner(d)), /malformed/],
  ['a foreign winner', (d) => (winner(d).record = envelope(OTHER)), /foreign_space/],
  [
    'foreign record evidence',
    (d) => d.evidence.push({ kind: 'record', record: envelope(OTHER), ...foreign }),
    /foreign_space/,
  ],
  [
    'a foreign stub',
    (d) => d.evidence.push({ kind: 'stub', stub: stub(OTHER), ...foreign }),
    /foreign_space/,
  ],
  [
    'a foreign queued copy',
    (d) => d.queue.map((q) => (q.record = envelope(OTHER))),
    /foreign_space/,
  ],
  [
    'a foreign deferred copy',
    (d) => d.deferred.push({ record: envelope(OTHER), ...foreign }),
    /foreign_space/,
  ],
];

export function localStoreConformance(name: string, create: () => Promise<StoreUnderTest>): void {
  describe(`LocalStore conformance: ${name}`, () => {
    it('keeps every field across reopen, apart from the same ids in another space', async () => {
      const { store, reopen } = await create();
      await store.transact(SPACE, fill);
      await store.transact(OTHER, (d) => {
        fill(d, OTHER, 10);
      });
      const reopened = await reopen();
      expect(await reopened.read(SPACE)).toEqual(filled());
      expect(await reopened.read(OTHER)).toEqual(filled(OTHER, 10));
    });

    it.each(failures)('keeps the committed state after %s', async (_, fail, error) => {
      const { store } = await create();
      await store.transact(SPACE, fill);
      const attempt = store.transact(SPACE, (draft) => (scramble(draft), fail(draft)));
      await expect(attempt).rejects.toThrow(error);
      expect(await store.read(SPACE)).toEqual(filled());
    });

    it('requires both guards and the exact signed refusal for fallback', async () => {
      const { store, reopen } = await create();
      const old = envelope(SPACE, 2);
      const lower = { version: 1, authorDeviceId: DEVICE };
      const replace = (d: SpaceData, copy = old) => {
        winner(d).record = envelope();
        d.versions.set(RECORD, lower);
        const ids = { recordId: RECORD, authorDeviceId: copy.authorDeviceId };
        d.rejected.set(signedKey(copy), {
          ...ids,
          seq: 2,
          reason: 'revoked_device',
          receivedAt: 1,
        });
      };
      await store.transact(SPACE, fill);
      const refuse = async (change: (d: SpaceData) => unknown, copy = old) => {
        const before = await store.read(SPACE);
        const attempt = store.transact(SPACE, (d) => {
          replace(d, copy);
          change(d);
        });
        await expect(attempt).rejects.toThrow('guard_regression');
        expect(await store.read(SPACE)).toEqual(before);
      };
      const hold = async (record: RecordEnvelope) => {
        await store.transact(SPACE, (d) => {
          winner(d).record = record;
        });
      };
      await refuse(() => undefined, envelope());
      const other = { ...old, authorDeviceId: OTHER };
      await hold(other);
      await refuse(() => undefined, other);
      await hold(old);
      await refuse(() => undefined, envelope(SPACE, 2, 1));
      await refuse((d) => d.rejected.delete(signedKey(old)));
      await refuse((d) => d.winners.delete(RECORD));
      await refuse((d) => d.versions.delete(RECORD));
      await refuse((d) => d.versions.set(RECORD, { ...lower, authorDeviceId: OTHER }));
      await refuse((d) => Object.assign(winner(d), { record: old }));
      await store.transact(SPACE, (d) => {
        replace(d);
      });
      const restored = await (await reopen()).read(SPACE);
      expect(winner(restored).record).toEqual(envelope());
      expect(restored.versions.get(RECORD)).toEqual(lower);
    });

    it.each([
      'revoked_device',
      'bad_payload',
      'no_write_rights',
      'bad_signature',
      'unknown_device',
      'equivocation',
    ])('checks full guard evidence for %s', async (reason) => {
      const { store } = await create();
      const record = envelope(SPACE, 2);
      await store.transact(SPACE, (d) => {
        fill(d);
        d.winners.delete(RECORD);
        d.evidence.push({ kind: 'record', record, seq: 2, receivedAt: 1 });
      });
      const before = await store.read(SPACE);
      const attempt = store.transact(SPACE, (d) => {
        d.rejected.set(signedKey(record), {
          recordId: RECORD,
          authorDeviceId: DEVICE,
          seq: 2,
          receivedAt: 1,
          reason,
        });
        d.winners.set(RECORD, winner(filled()));
        d.versions.set(RECORD, { version: 1, authorDeviceId: DEVICE });
      });
      if (['revoked_device', 'bad_payload', 'no_write_rights'].includes(reason)) {
        await attempt;
        expect(winner(await store.read(SPACE)).record).toEqual(envelope());
      } else {
        await expect(attempt).rejects.toThrow('guard_regression');
        expect(await store.read(SPACE)).toEqual(before);
      }
    });

    it('keeps the guard over refused evidence while another copy is the winner', async () => {
      const { store } = await create();
      const record = envelope(SPACE, 2);
      await store.transact(SPACE, (d) => {
        fill(d);
        winner(d).record = envelope();
        d.evidence.push({ kind: 'record', record, seq: 2, receivedAt: 1 });
      });
      const before = await store.read(SPACE);
      const attempt = store.transact(SPACE, (d) => {
        const ids = { recordId: RECORD, authorDeviceId: DEVICE };
        d.rejected.set(signedKey(record), { ...ids, seq: 2, receivedAt: 1, reason: 'bad_payload' });
        d.versions.set(RECORD, { version: 1, authorDeviceId: DEVICE });
      });
      await expect(attempt).rejects.toThrow('guard_regression');
      expect(await store.read(SPACE)).toEqual(before);
    });

    it('refuses to lower a committed version or counter', async () => {
      const { store } = await create();
      await store.transact(SPACE, fill);
      const lowered: ((d: SpaceData) => unknown)[] = [
        (d) => d.versions.set(RECORD, { version: 1, authorDeviceId: DEVICE }),
        (d) => d.counters.set(DEVICE, { devSeq: 1, prevHash: bytes(9) }),
      ];
      for (const lower of lowered)
        await expect(store.transact(SPACE, lower)).rejects.toThrow('guard_regression');
      expect(await store.read(SPACE)).toEqual(filled());
    });

    it('keeps a transaction started inside a callback', async () => {
      const { store } = await create();
      const inner: Promise<number>[] = [];
      await store.transact(SPACE, (d) => {
        inner.push(store.transact(SPACE, (nested) => (nested.cursor += 1)));
        d.syncedAt = 3;
      });
      await Promise.all(inner);
      expect(await store.read(SPACE)).toMatchObject({ revision: 2, cursor: 1, syncedAt: 3 });
    });

    it('serializes transactions, rejects a stale revision and notifies commits', async () => {
      const { store } = await create();
      const seen: Change[] = [];
      const stop = store.subscribe((change) => seen.push(change));
      const bump = (d: SpaceData) => (d.cursor += 1);
      const results = await Promise.all(
        Array.from({ length: 20 }, () => store.transact(SPACE, bump)),
      );
      expect(results).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
      for (const stale of [19, 21])
        await expect(store.transact(SPACE, bump, stale)).rejects.toThrow('revision_conflict');
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(seen.map((c) => c.revision)).toEqual(results);
      stop();
      await expect(store.transact(SPACE, bump, 20)).resolves.toBe(21);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(seen).toHaveLength(20);
    });

    it('does not share byte arrays with callers', async () => {
      const { store } = await create();
      const record = envelope();
      const leaked = await store.transact(SPACE, (d) => {
        d.counters.set(DEVICE, { devSeq: 1, prevHash: record.prevHash });
        d.deferred.push({ record, seq: 1, receivedAt: 1 });
        return d;
      });
      record.prevHash.fill(0xff);
      leaked.counters.get(DEVICE)?.prevHash.fill(0xff);
      (await store.read(SPACE)).counters.get(DEVICE)?.prevHash.fill(0xff);
      (await store.read(SPACE)).deferred[0]?.record.prevHash.fill(0xff);
      const held = await store.read(SPACE);
      expect(held.counters.get(DEVICE)?.prevHash).toEqual(bytes(1));
      expect(held.deferred[0]?.record.prevHash).toEqual(bytes(1));
    });
  });
}
