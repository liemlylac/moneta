import type { RecordEnvelope } from '@moneta/crypto';
import { describe, expect, it } from 'vitest';
import { emptySpace, type Change, type LocalStore } from './local-store.js';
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
function envelope(spaceId = SPACE, version = 1): RecordEnvelope {
  return {
    ...{ spaceId, recordId: RECORD, epoch: 0, schemaVersion: 1, format: 1, version },
    ...{ authorDeviceId: DEVICE, devSeq: version, prevHash: bytes(version) },
    ...{ nonce: bytes(2, 24), ciphertext: bytes(3, 272), signature: bytes(4, 64) },
  };
}

function fill(draft: SpaceData): void {
  const record = envelope();
  const times = { updatedAt: null, deletedAt: null, receivedAt: 5 };
  draft.cursor = 7;
  draft.syncedAt = 5;
  draft.winners.set(RECORD, { record, seq: null, state: 'verified', dirty: true, ...times });
  const { ciphertext: _, ...rest } = record;
  draft.evidence.push(
    { kind: 'record', record, seq: 6, receivedAt: 5 },
    { kind: 'stub', stub: { ...rest, ciphertextHash: bytes(8) }, seq: 7, receivedAt: 5 },
  );
  draft.versions.set(RECORD, { version: 2, authorDeviceId: DEVICE });
  const nothing = { seq: null, recordId: null, authorDeviceId: null };
  draft.rejected.set('page-1:0', { ...nothing, reason: 'malformed', receivedAt: 5 });
  draft.appliedHeads.set(0, { recordId: RECORD, version: 1, hash: 'h' });
  draft.counters.set(DEVICE, { devSeq: 2, prevHash: bytes(9) });
  for (const version of [1, 2])
    draft.queue.push({
      ...{ record: envelope(SPACE, version), deleted: false, batchId: null, queuedAt: 5 },
      ...{ attempts: 0, notBefore: 0, redoneAt: [], receipt: null },
    });
  draft.badges.push({ recordId: RECORD, version: 1, authorDeviceId: DEVICE, devSeq: 1 });
}

export function localStoreConformance(name: string, create: () => Promise<StoreUnderTest>): void {
  describe(`LocalStore conformance: ${name}`, () => {
    it('keeps every field across reopen, including queued versions and null seq', async () => {
      const { store, reopen } = await create();
      await store.transact(SPACE, fill);
      const expected = emptySpace();
      fill(expected);
      // The same record id in another space leaves this one alone.
      await store.transact(OTHER, (d) =>
        d.versions.set(RECORD, { version: 9, authorDeviceId: '' }),
      );
      expect(await (await reopen()).read(SPACE)).toEqual({ ...expected, revision: 1 });
    });

    it('commits nothing, cursor included, when the callback or the commit check fails', async () => {
      const { store } = await create();
      const move = (d: SpaceData) => d.winners.set(OTHER, d.winners.get(RECORD) as StoredRecord);
      const alien = (d: SpaceData) =>
        d.evidence.push({ kind: 'record', record: envelope(OTHER), seq: 1, receivedAt: 1 });
      for (const [fail, code] of [
        [() => JSON.parse('{') as unknown, SyntaxError],
        [() => Promise.resolve(), /async_callback/],
        [move, /malformed/],
        [alien, /foreign_space/],
      ] as const) {
        const attempt = store.transact(SPACE, (draft) => (fill(draft), fail(draft)));
        await expect(attempt).rejects.toThrow(code);
        expect(await store.read(SPACE)).toEqual(emptySpace());
      }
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
      await expect(store.transact(SPACE, bump, 19)).rejects.toThrow('revision_conflict');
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
        return d;
      });
      record.prevHash.fill(0xff);
      leaked.counters.get(DEVICE)?.prevHash.fill(0xff);
      (await store.read(SPACE)).counters.get(DEVICE)?.prevHash.fill(0xff);
      expect((await store.read(SPACE)).counters.get(DEVICE)?.prevHash).toEqual(bytes(1));
    });
  });
}
