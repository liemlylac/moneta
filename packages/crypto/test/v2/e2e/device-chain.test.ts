import { describe, expect, it } from 'vitest';
import { randomBytes } from '@noble/hashes/utils.js';
import {
  chainLinkOf,
  checkChainLink,
  encryptRecord,
  GENESIS_PREV_HASH,
  recordHash,
  RecordError,
  type ChainLink,
  type RecordEnvelope,
} from '../../../src/v2/records.js';
import { MemoryKeyStore } from '../../../src/v2/testing/memory-keystore.js';

const SPACE = '01890a5d-ac96-774b-bcce-b302099a0001';
const DEVICE = '01890a5d-ac96-774b-bcce-b302099a00d1';
const inner = (amount: number) => ({
  payload: { amount },
  deleted: false,
  seen: {},
  keyringHead: null,
});

async function writeChain(
  store: MemoryKeyStore,
  key: Uint8Array,
  amounts: number[],
): Promise<RecordEnvelope[]> {
  const out: RecordEnvelope[] = [];
  let prevHash: Uint8Array = GENESIS_PREV_HASH;
  for (const [i, amount] of amounts.entries()) {
    const header = {
      spaceId: SPACE,
      recordId: `01890a5d-ac96-774b-bcce-b3020000000${String(i)}`,
      epoch: 0,
      schemaVersion: 1,
      authorDeviceId: DEVICE,
      version: 1,
      devSeq: i + 1,
      prevHash,
    };
    const record = await encryptRecord(header, inner(amount), key, store);
    const link = chainLinkOf(record);
    prevHash = recordHash(link, link.nonce, link.ciphertextHash);
    out.push(record);
  }
  return out;
}

function verifyChain(records: RecordEnvelope[]): void {
  let prev: ChainLink | undefined;
  for (const record of records) {
    if (prev) checkChainLink(prev, record);
    prev = chainLinkOf(record);
  }
}

describe('e2e: per-device hash chain', () => {
  it('a device writes a chain that every reader verifies', async () => {
    const store = new MemoryKeyStore();
    await store.generateSigningKey();
    const records = await writeChain(store, randomBytes(32), [1000, 2000, 3000]);
    expect(() => {
      verifyChain(records);
    }).not.toThrow();
  });

  it('a forked history shown to two readers is detected where they meet', async () => {
    const store = new MemoryKeyStore();
    await store.generateSigningKey();
    const key = randomBytes(32);
    const [r1, r2, r3] = await writeChain(store, key, [1000, 2000, 3000]);
    if (!r1 || !r2 || !r3) throw new Error('chain too short');
    // The same device signs a different record 2 for reader B (or the server replays a fork).
    const fork = await encryptRecord(
      { ...r2, recordId: '01890a5d-ac96-774b-bcce-b302000000ff' },
      inner(9_999_000),
      key,
      store,
    );
    expect(() => {
      verifyChain([r1, fork]);
    }).not.toThrow();
    // Reader B holds the fork; the device's real record 3 links to r2, not to the fork.
    expect(() => {
      checkChainLink(chainLinkOf(r2), r3);
    }).not.toThrow();
    expect(() => {
      checkChainLink(chainLinkOf(fork), r3);
    }).toThrow(RecordError);
  });
});
