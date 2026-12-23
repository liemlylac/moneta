import { stubOf } from '@moneta/crypto';
import { Envelope, RecordStub } from '@moneta/schema';
import { beforeEach, describe, expect, expectTypeOf, it } from 'vitest';
import { spaceId } from '../../../src/storage/keys.js';
import type { RecordCommitItem, RecordEntry, Records } from '../../../src/storage/ports/records.js';

const uuid = (n: number) => `00000000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const space = spaceId(uuid(1));
const otherSpace = spaceId(uuid(2));
const create = { kind: 'ledger' } as const;
const hashes = {
  1: 'wtnUIW7NGOv4UBgysrG9p_EORXlryNXEodRBvnElGIg',
  2: 'F0hQEh3JxT1ks3uYT75R-duXmHwFPP2MrJr8csvBz60',
  3: 'gRo_HgNGJpxD8331ZP__9vzICUvf2QXIiIOnWipUaOw',
};
const bytes = (length: number, value = 0) => Buffer.alloc(length, value).toString('base64url');

function item(id: number, devSeq: number, version = 1, device = 1, fill: keyof typeof hashes = 1) {
  return {
    envelope: {
      spaceId: space,
      recordId: uuid(id),
      authorDeviceId: uuid(device),
      version,
      devSeq,
      epoch: 0,
      format: 1,
      schemaVersion: 1,
      prevHash: bytes(32),
      nonce: bytes(24, devSeq),
      ciphertext: bytes(272, fill),
      signature: bytes(64),
    },
    deleted: false,
    store: 'normal',
  } as const;
}

function expectCopy(
  entries: RecordEntry[],
  copy: RecordCommitItem,
  seq: number,
  hash: string,
  row: boolean,
) {
  const entry = entries.find((entry) => entry.seq === seq);
  const { ciphertext, nonce, prevHash, signature, ...header } = copy.envelope;
  expect(entry).toMatchObject({ ...header, nonce, prevHash, signature });
  if (row) {
    const parsed = Envelope.parse(entry);
    expect(parsed.ciphertext).toBe(ciphertext);
    const { ciphertextHash } = stubOf({
      ...header,
      ciphertext: Buffer.from(parsed.ciphertext, 'base64url'),
      nonce: Buffer.from(nonce, 'base64url'),
      prevHash: Buffer.from(prevHash, 'base64url'),
      signature: Buffer.from(signature, 'base64url'),
    });
    expect(Buffer.from(ciphertextHash).toString('base64url')).toBe(hash);
  } else {
    expect(RecordStub.parse(entry).ciphertextHash).toBe(hash);
  }
}

export function recordsSuite(
  setup: () =>
    | { records: Records; reopen(): Records | Promise<Records> }
    | Promise<{ records: Records; reopen(): Records | Promise<Records> }>,
): void {
  describe('records port', () => {
    let records: Records;
    let reopen: () => Records | Promise<Records>;
    // Every setup() call must return an empty store.
    beforeEach(async () => {
      ({ records, reopen } = await setup());
    });
    const genesis = (items: readonly RecordCommitItem[] = [item(10, 1)]) =>
      records.commit(space, { expectedRevision: 0, create, items });
    const commit = (items: readonly RecordCommitItem[], requireAll = false) =>
      records.commit(space, { expectedRevision: 1, items, requireAll });
    const read = () => records.readRange(space, 0, 500, 'asc');

    it.each(['winner first', 'loser first', 'concurrent'] as const)(
      'orders version ties: %s',
      async (order) => {
        await genesis();
        const winner = item(10, 2, 2, 1, 2);
        const loser = item(10, 1, 2, 2, 3);
        if (order === 'winner first') {
          await commit([winner]);
          await commit([loser]);
        } else if (order === 'loser first') {
          await commit([loser]);
          await commit([winner]);
        } else {
          await Promise.all([commit([winner]), commit([loser])]);
        }
        const entries = await read();
        expect(entries.map(({ seq }) => seq)).toEqual([1, 2, 3]);
        expectCopy(entries, item(10, 1), 1, hashes[1], false);
        const winningSeq = entries.find(
          ({ version, authorDeviceId }) => version === 2 && authorDeviceId === uuid(1),
        )!.seq;
        expectCopy(entries, winner, winningSeq, hashes[2], true);
        expectCopy(entries, loser, winningSeq === 2 ? 3 : 2, hashes[3], false);
      },
    );

    it.each([true, false])('orders different versions, higher first = %s', async (higherFirst) => {
      const lower = item(10, 1, 1, 1, 1);
      const higher = item(10, 1, 2, 2, 2);
      await genesis([higherFirst ? higher : lower]);
      await commit([higherFirst ? lower : higher]);
      const entries = await read();
      expect(entries).toHaveLength(2);
      expectCopy(entries, higher, higherFirst ? 1 : 2, hashes[2], true);
      expectCopy(entries, lower, higherFirst ? 2 : 1, hashes[1], false);
    });

    it.each([true, false])('orders copies in one batch, higher first = %s', async (higherFirst) => {
      await genesis();
      const lower = item(11, 2, 1, 1, 1);
      const higher = item(11, 3, 2, 1, 2);
      const winner = { recordId: uuid(11), outcome: 'row', seq: higherFirst ? 2 : 3 };
      const loser = { recordId: uuid(11), outcome: 'stub', seq: higherFirst ? 3 : 2 };
      expect(await commit(higherFirst ? [higher, lower] : [lower, higher])).toEqual({
        status: 'committed',
        results: higherFirst ? [winner, loser] : [loser, winner],
      });
      const entries = await records.readRange(space, 1, 10, 'asc');
      expect(entries.map(({ seq }) => seq)).toEqual([2, 3]);
      expectCopy(entries, higher, winner.seq, hashes[2], true);
      expectCopy(entries, lower, loser.seq, hashes[1], false);
    });

    it('stores identical copies in one batch just once', async () => {
      await genesis();
      const copy = item(11, 2);
      const result = { recordId: uuid(11), outcome: 'row', seq: 2 };
      expect(await commit([copy, copy])).toEqual({
        status: 'committed',
        results: [result, result],
      });
      const entries = await records.readRange(space, 1, 10, 'asc');
      expect(entries).toHaveLength(1);
      expectCopy(entries, copy, 2, hashes[1], true);
    });

    it('refuses an update to a record marked immutable earlier in the same batch', async () => {
      await genesis();
      const start = { ...item(11, 2), immutable: true };
      expect(await commit([start, item(11, 3, 2)])).toEqual({
        status: 'committed',
        results: [
          { recordId: uuid(11), outcome: 'row', seq: 2 },
          { recordId: uuid(11), outcome: 'refused', reason: 'conflict' },
        ],
      });
      const entries = await records.readRange(space, 1, 10, 'asc');
      expect(entries).toHaveLength(1);
      expectCopy(entries, start, 2, hashes[1], true);
    });

    it('returns detached entries and lists stubs in ascending sequence order', async () => {
      await genesis([item(10, 1), item(11, 2)]);
      await commit([item(11, 3, 2), item(10, 4, 2)]);
      const ids = [uuid(11), uuid(10)];
      const stubs = await records.getStubs(space, ids);
      expect(stubs.map(({ seq }) => seq)).toEqual([1, 2]);
      stubs[0]!.ciphertextHash = hashes[2];
      expect((await records.getStubs(space, ids))[0]?.ciphertextHash).toBe(hashes[1]);
      const entries = await records.readRange(space, 2, 10, 'asc');
      entries[0]!.nonce = bytes(24);
      expect((await records.readRange(space, 2, 10, 'asc'))[0]?.nonce).toBe(bytes(24, 3));
    });

    it('returns current row or stub outcomes on retries and stores concurrent batches once', async () => {
      const start = item(10, 1);
      await genesis([start]);
      const retry = (copy: RecordCommitItem, outcome: 'row' | 'stub', seq: number) =>
        expect(commit([copy])).resolves.toEqual({
          status: 'committed',
          results: [{ recordId: copy.envelope.recordId, outcome, seq }],
        });
      await retry(start, 'row', 1);
      const batch = [item(10, 2, 3), item(11, 3)];
      const [first, second] = await Promise.all([commit(batch), commit(batch)]);
      expect(first).toEqual(second);
      await retry(start, 'stub', 1);
      const loser = item(10, 4, 2);
      await retry(loser, 'stub', 4);
      await retry(loser, 'stub', 4);
      expect((await read()).map(({ seq }) => seq)).toEqual([1, 2, 3, 4]);
    });

    it('keeps refusal reasons across classification changes, higher versions and reopened handles', async () => {
      await genesis();
      const normal = item(11, 2);
      const refused = { ...normal, store: 'stub_only', reason: 'forbidden' } as const;
      const expected = {
        status: 'committed',
        results: [{ recordId: uuid(11), outcome: 'refused_stub', seq: 2, reason: 'forbidden' }],
      };
      expect(await commit([refused])).toEqual(expected);
      expect(await commit([normal])).toEqual(expected);
      await commit([item(11, 3, 2)]);
      records = await reopen();
      expect(await commit([normal])).toEqual(expected);
      expect((await read()).map(({ seq }) => seq)).toEqual([1, 2, 3]);
      expectCopy(await read(), normal, 2, hashes[1], false);
      expectCopy(await read(), item(11, 3, 2), 3, hashes[1], true);
    });

    it('refuses duplicate versions, immutable updates and device counters used by rows or stubs', async () => {
      await genesis([item(10, 1), { ...item(11, 2), immutable: true }]);
      await commit([item(10, 3, 2)]);
      await commit([{ ...item(12, 4), store: 'stub_only', reason: 'forbidden' }]);
      const before = await read();
      const rejected = [
        item(10, 5),
        item(10, 5, 1, 2),
        item(10, 1, 1, 2),
        item(10, 5, 2),
        item(11, 5, 2),
        item(13, 3),
        item(13, 1),
        item(13, 4),
      ];
      expect(await commit(rejected)).toEqual({
        status: 'committed',
        results: rejected.map(({ envelope }) => ({
          recordId: envelope.recordId,
          outcome: 'refused',
          reason: 'conflict',
        })),
      });
      expect(await read()).toEqual(before);
    });

    it('rolls back a whole batch on conflict when required, including proposed demotions', async () => {
      await genesis();
      const batch = [item(10, 2, 2), item(11, 2), item(12, 3), item(10, 1)];
      const before = await read();
      expect(await commit(batch, true)).toMatchObject({
        status: 'rejected',
        results: [
          { outcome: 'refused', reason: 'conflict' },
          { outcome: 'refused', reason: 'conflict' },
          { outcome: 'refused', reason: 'conflict' },
          { outcome: 'row', seq: 1 },
        ],
      });
      expect(await read()).toEqual(before);
      expect(await commit(batch)).toMatchObject({
        status: 'committed',
        results: [
          { outcome: 'row', seq: 2 },
          { outcome: 'refused' },
          { outcome: 'row', seq: 3 },
          { outcome: 'stub', seq: 1 },
        ],
      });
    });

    it('guards creation and ordinary writes by revision', async () => {
      await expect(commit([item(10, 1)])).resolves.toEqual({ status: 'stale', revision: 0 });
      await expect(
        records.commit(space, { expectedRevision: 0, items: [item(10, 1)] }),
      ).rejects.toMatchObject({ kind: 'not_found' });
      expect(
        await genesis([{ ...item(10, 1), store: 'stub_only', reason: 'forbidden' }]),
      ).toMatchObject({ status: 'rejected' });
      const outcomes = await Promise.all([genesis([item(10, 1)]), genesis([item(11, 2)])]);
      expect(outcomes.map(({ status }) => status).sort()).toEqual(['committed', 'stale']);
      expect(outcomes).toContainEqual({ status: 'stale', revision: 1 });
      expect(await read()).toHaveLength(1);
      expect(await records.readRange(otherSpace, 0, 5, 'asc')).toEqual([]);
      expect(await records.getStubs(otherSpace, [uuid(10)])).toEqual([]);
      expect(await records.purgeBefore(otherSpace, Date.now())).toBe(0);
    });

    it('allocates contiguous ranges to 50 concurrent commits while a reader advances', async () => {
      await genesis();
      let cursor = 1;
      const completion = new AbortController();
      const reader = (async () => {
        for (;;) {
          const writersFinished = completion.signal.aborted;
          const page = await records.readRange(space, cursor, 7, 'asc');
          for (const { seq } of page) expect(seq).toBe(++cursor);
          if (page.length === 0) {
            if (writersFinished) return;
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
          }
        }
      })();
      try {
        await Promise.all(
          Array.from({ length: 50 }, async (_, batch) => {
            const items = Array.from({ length: 3 }, (_, index) => {
              const offset = batch * 3 + index;
              return item(20 + offset, 2 + offset);
            });
            const result = await commit(items);
            if (result.status !== 'committed') throw new Error('batch did not commit');
            const seqs = result.results.flatMap((entry) => ('seq' in entry ? [entry.seq] : []));
            expect(seqs).toEqual([seqs[0], seqs[0]! + 1, seqs[0]! + 2]);
          }),
        );
      } finally {
        completion.abort();
        await reader;
      }
      expect(cursor).toBe(151);
    });

    it('pages exclusively in both directions and purges tombstones and stubs with their refusals', async () => {
      await genesis();
      const normal = item(12, 3);
      await commit([
        { ...item(11, 2), deleted: true },
        { ...normal, store: 'stub_only', reason: 'forbidden' },
      ]);
      const rows = await read();
      expect(rows).toHaveLength(3);
      const tombstone = Envelope.parse(rows[1]);
      const stub = RecordStub.parse(rows[2]);
      expect(tombstone.deletedAt).toBe(tombstone.updatedAt);
      expect(await records.getStubs(space, [uuid(12), uuid(12), uuid(99)])).toEqual([stub]);
      expect(await records.readRange(space, 1, 1, 'asc')).toEqual([rows[1]]);
      expect(await records.readRange(space, 3, 1, 'desc')).toEqual([rows[1]]);
      expect(await records.readRange(space, 4, 2, 'desc')).toEqual([rows[2], rows[1]]);
      expect(await records.readRange(space, 3, 2, 'asc')).toEqual([]);
      expect(await records.readRange(space, 1, 2, 'desc')).toEqual([]);
      expect(await records.readRange(space, 0, 0, 'asc')).toEqual([]);
      const cutoff = Date.parse(stub.supersededAt);
      expect(await records.purgeBefore(space, Date.parse(tombstone.updatedAt))).toBe(0);
      expect(await records.purgeBefore(space, cutoff + 1)).toBe(2);
      expect(await records.getStubs(space, [uuid(12)])).toEqual([]);
      expect(await read()).toEqual([rows[0]]);
      expect(await commit([normal])).toMatchObject({ results: [{ outcome: 'row', seq: 4 }] });
      expect(await commit([normal])).toMatchObject({ results: [{ outcome: 'row', seq: 4 }] });
      const replacement = item(11, 5, 1, 1, 2);
      expect(await commit([replacement])).toMatchObject({ results: [{ outcome: 'row', seq: 5 }] });
      const afterPurge = await read();
      expect(afterPurge.map(({ seq }) => seq)).toEqual([1, 4, 5]);
      expectCopy(afterPurge, replacement, 5, hashes[2], true);
    });

    it('rejects malformed storage inputs without publishing partial writes', async () => {
      await genesis();
      const wrongPartition = {
        ...item(12, 3),
        envelope: { ...item(12, 3).envelope, spaceId: otherSpace },
      };
      await expect(commit([item(11, 2), wrongPartition])).rejects.toThrow();
      await expect(
        commit([{ ...item(12, 3), store: 'stub_only', reason: 'free text' }]),
      ).rejects.toThrow();
      await expect(records.readRange(space, -1, 5, 'asc')).rejects.toThrow();
      await expect(records.readRange(space, 0, -1, 'desc')).rejects.toThrow();
      await expect(records.purgeBefore(space, NaN)).rejects.toThrow();
      expect((await read()).map(({ seq }) => seq)).toEqual([1]);
      expect(await commit([item(11, 2)])).toMatchObject({ results: [{ outcome: 'row', seq: 2 }] });
    });

    it('exposes exactly the row and stub columns from the spec', () => {
      type Pull = Awaited<ReturnType<Records['readRange']>>[number];
      expectTypeOf<keyof Extract<Pull, { ciphertext: string }>>().toEqualTypeOf<keyof Envelope>();
      expectTypeOf<keyof Extract<Pull, { ciphertextHash: string }>>().toEqualTypeOf<
        keyof RecordStub
      >();
      expectTypeOf<Awaited<ReturnType<Records['getStubs']>>[number]>().toEqualTypeOf<RecordStub>();
    });
  });
}
