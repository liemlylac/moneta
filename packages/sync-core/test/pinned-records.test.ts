import { chainLinkOf, keyringHeadOf, stubOf } from '@moneta/crypto';
import type { RecordEnvelope, Verdict } from '@moneta/crypto';
import { expect, it } from 'vitest';
import type { StoredRecord } from '../src/local/local-store.js';
import { MemoryLocalStore } from '../src/local/memory-store.js';
import { maintainVerifiedSpace } from '../src/sync/pinned-records.js';
const DAY = 86_400_000;
const id = (n: number) => `01938c2a-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const SPACE = id(0xe1);
const DEVICE = id(1);
const RECORD = id(0xd1);
const NOW = 1000 * DAY;
const OLD = NOW - 90 * DAY - 1;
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
const config = {
  walletMeta: { recordId: id(2), name: 'Wallet', baseCurrency: 'USD' },
  categories: [{ recordId: id(3), name: 'Food' }],
  budgets: [],
};
const second = {
  categories: [],
  budgets: [{ recordId: id(4), amount: 1, currency: 'USD', period: 'weekly' as const }],
};
const live = [{ payload: { config } }, { payload: { config: second } }];
const inner = { deleted: true, payload: null, seen: {}, keyringHead: null };
async function setup() {
  const store = new MemoryLocalStore();
  const rows = [2, 3, 4, 5, 6].map((n) => held({ recordId: id(n), version: 2, devSeq: n }));
  const verdicts = new Map<string, Verdict>();
  const tombstones = rows.map(({ record }) => {
    const hash = keyringHeadOf(chainLinkOf(record)).hash;
    verdicts.set(
      hash,
      record.recordId === id(5) ? { state: 'applied', reason: 'withdrawal' } : { state: 'applied' },
    );
    return { hash, verifiedAt: OLD, inner };
  });
  const pins = new Map([[1, { recordId: id(9), version: 1, hash: 'head' }]]);
  await store.transact(SPACE, (d) => {
    d.cursor = 10;
    d.syncedAt = NOW;
    d.appliedHeads = pins;
    for (const row of rows) d.winners.set(row.record.recordId, row);
    d.evidence.push({
      kind: 'stub',
      stub: stubOf(envelope({ recordId: id(5) })),
      seq: 1,
      receivedAt: OLD,
    });
    d.rejected.set('old', {
      seq: 1,
      recordId: null,
      authorDeviceId: null,
      reason: 'malformed',
      receivedAt: OLD,
    });
  });
  const assessment = {
    floors: { [DEVICE]: 100 },
    missing: [],
    missingKeyringHeads: [],
    badgedStubs: [],
    equivocating: [],
  };
  const input = { spaceId: SPACE, now: NOW, tombstones, assessment };
  const read = () => store.read(SPACE);
  const verified = {
    replay: { status: 'published' as const, pins, verdicts },
    judged: new Map(),
    live,
  };
  const maintain = async (extra: Partial<Parameters<typeof maintainVerifiedSpace>[3]> = {}) =>
    maintainVerifiedSpace(store, await read(), input, { ...verified, ...extra });
  const run = (status: 'published' | 'pending' | 'held', snapshots: typeof live = []) =>
    maintain({ replay: { status, pins, verdicts }, live: snapshots });
  return { store, input, verified, read, run, maintain };
}
it('protects every live config and the withdrawal with its stub, then releases only config', async () => {
  const { read, run } = await setup();
  expect((await run('published', live))?.reclaimedRecordIds).toEqual([id(6)]);
  expect([...(await read()).winners.keys()]).toEqual([2, 3, 4, 5].map(id));
  expect((await run('published'))?.reclaimedRecordIds).toEqual([2, 3, 4].map(id));
  const data = await read();
  expect([...data.winners.keys()]).toEqual([id(5)]);
  expect(data.evidence).toMatchObject([{ kind: 'stub', stub: { recordId: id(5) } }]);
});
it.each(['held', 'pending'] as const)(
  'leaves the whole mirror untouched for %s replay',
  async (status) => {
    const { read, run } = await setup();
    const before = await read();
    await run(status);
    expect(await read()).toEqual(before);
  },
);

// Record 6 is the one tombstone that nothing else protects.
it.each(['pin', 'judged keyring copy', 'refused winner', 'refused evidence'])(
  'keeps a tombstone needed by a %s',
  async (reason) => {
    const { store, verified, maintain, read } = await setup();
    const { pins, verdicts } = verified.replay;
    const winner = (await read()).winners.get(id(6))?.record as RecordEnvelope;
    const older = envelope({ recordId: id(6), devSeq: 7 });
    const hash = (record: RecordEnvelope) => keyringHeadOf(chainLinkOf(record)).hash;
    const refuse = (record: RecordEnvelope) => ({
      replay: {
        ...verified.replay,
        verdicts: new Map([...verdicts, [hash(record), { state: 'invalid' as const }]]),
      },
    });
    if (reason === 'refused evidence')
      await store.transact(SPACE, (d) => {
        d.evidence.push({ kind: 'record', record: older, seq: 1, receivedAt: OLD });
      });
    const head = { recordId: id(6), version: 1, hash: 'head' };
    const copy = { inner: { payload: { kind: 'epoch' } } };
    const extra = {
      pin: { replay: { ...verified.replay, pins: new Map([...pins, [2, head]]) } },
      'judged keyring copy': { judged: new Map([[id(6), [copy]]]) as never },
      'refused winner': refuse(winner),
      'refused evidence': refuse(older),
    }[reason];
    expect((await maintain(extra))?.reclaimedRecordIds).toEqual([]);
    expect((await read()).winners.has(id(6))).toBe(true);
    expect((await maintain())?.reclaimedRecordIds).toEqual([id(6)]);
  },
);

it('refuses pins computed over an older revision', async () => {
  const { store, input, verified, read } = await setup();
  const stale = await read();
  await store.transact(SPACE, (d) => {
    d.cursor += 1;
  });
  const before = await read();
  await expect(maintainVerifiedSpace(store, stale, input, verified)).rejects.toThrow();
  expect(await read()).toEqual(before);
});
