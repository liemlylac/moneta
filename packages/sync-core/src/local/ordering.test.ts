import {
  encryptRecord,
  generateSpaceKey,
  MAX_VERSION,
  MemoryKeyStore,
  RecordError,
  recordAad,
  recordSigningInput,
} from '@moneta/crypto';
import type { RecordEnvelope, RecordHeader } from '@moneta/crypto';
import { describe, expect, it } from 'vitest';
import { chooseWinner, compareCopies, type VersionKey } from './ordering.js';

const SPACE = '01890a5d-ac96-774b-bcce-b302099a0001';
const RECORD = '01890a5d-ac96-774b-bcce-b302099a0002';
const OTHER = '01890a5d-ac96-774b-bcce-b302099a0009';
// Differ in a digit against a letter, where only byte order is unambiguous.
const LOW = '01890a5d-ac96-774b-bcce-b302099a0090';
const MID = '01890a5d-ac96-774b-bcce-b302099a00a0';
const HIGH = '01890a5d-ac96-774b-bcce-b302099a00f0';

const store = new MemoryKeyStore();
await store.generateSigningKey();
const key = generateSpaceKey();

function signed(over: Partial<RecordHeader> = {}): Promise<RecordEnvelope> {
  const header = {
    spaceId: SPACE,
    recordId: RECORD,
    epoch: 0,
    schemaVersion: 1,
    authorDeviceId: LOW,
    version: 1,
    devSeq: 1,
    prevHash: new Uint8Array(32),
    ...over,
  };
  const inner = { payload: null, deleted: true, seen: {}, keyringHead: null };
  return encryptRecord(header, inner, key, store);
}

async function atFormat(record: RecordEnvelope, format: number): Promise<RecordEnvelope> {
  const input = recordSigningInput(format, recordAad(record), record.nonce, record.ciphertext);
  return { ...record, format, signature: await store.sign(input) };
}

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    if (error instanceof RecordError) return error.code;
    throw error;
  }
  return 'ok';
};

const permutations = <T>(items: T[]): T[][] =>
  items.length <= 1
    ? [items]
    : items.flatMap((item, i) =>
        permutations(items.filter((_, j) => j !== i)).map((rest) => [item, ...rest]),
      );

const accept = (copies: RecordEnvelope[]) =>
  copies.reduce<VersionKey | undefined>(
    (highest, copy) => (chooseWinner(copy, highest) === 'wins' ? copy : highest),
    undefined,
  );

const v1 = await signed();
const v2low = await signed({ version: 2 });
const v2mid = await signed({ version: 2, authorDeviceId: MID });
const v2high = await signed({ version: 2, authorDeviceId: HIGH });

describe('compareCopies', () => {
  it('orders by version before author', () => {
    const newer = { ...v2high };
    expect(compareCopies(newer, v1)).toBeGreaterThan(0);
    expect(compareCopies(v1, newer)).toBeLessThan(0);
  });

  it('breaks a version tie toward the bytewise lower author', () => {
    expect(compareCopies(v2low, v2mid)).toBeGreaterThan(0);
    expect(compareCopies(v2mid, v2low)).toBeLessThan(0);
    expect(compareCopies(v2mid, v2high)).toBeGreaterThan(0);
  });

  it('ignores epoch, devSeq and format', async () => {
    const other = await atFormat(await signed({ version: 2, epoch: 5, devSeq: 1 }), 2);
    expect(compareCopies(other, v2low)).toBe(0);
  });

  it('refuses copies of another space or record', () => {
    expect(code(() => compareCopies(v1, { ...v1, spaceId: OTHER }))).toBe('malformed');
    expect(code(() => compareCopies(v1, { ...v1, recordId: OTHER }))).toBe('malformed');
  });
});

describe('chooseWinner', () => {
  it('accepts the first copy', () => {
    expect(chooseWinner(v2high, undefined)).toBe('wins');
  });

  it('reports wins, equal, losing and older apart', () => {
    expect(chooseWinner(v2low, v2mid)).toBe('wins');
    expect(chooseWinner(v2mid, v2mid)).toBe('equal');
    expect(chooseWinner(v2high, v2mid)).toBe('losing');
    expect(chooseWinner(v1, v2mid)).toBe('older');
  });

  it('keeps a replay below the guard older even from the lowest author', () => {
    expect(chooseWinner(v1, v2high)).toBe('older');
  });

  it('works from a stored guard with no accepted copy', () => {
    const guard = { spaceId: SPACE, recordId: RECORD, version: 2, authorDeviceId: MID };
    expect(chooseWinner(v1, guard)).toBe('older');
    expect(chooseWinner(v2low, guard)).toBe('wins');
  });

  it('lets a higher format lose to the lower author', async () => {
    const newer = await atFormat(v2mid, 2);
    expect(chooseWinner(newer, v2low)).toBe('losing');
    expect(chooseWinner(v2low, newer)).toBe('wins');
  });

  it('reaches the same guard in every arrival order', async () => {
    const copies = [v1, v2low, await atFormat(v2mid, 2), v2high];
    for (const order of permutations(copies)) expect(accept(order)).toBe(v2low);
  });

  it('holds MAX_VERSION against every lower version', async () => {
    const top = await signed({ version: MAX_VERSION, authorDeviceId: HIGH });
    for (const order of permutations([v1, v2low, top])) expect(accept(order)).toBe(top);
  });

  it('refuses a candidate of another space or record', async () => {
    for (const over of [{ spaceId: OTHER }, { recordId: OTHER }]) {
      const foreign = await signed({ ...over, version: 3 });
      expect(code(() => chooseWinner(foreign, v1))).toBe('malformed');
      const stale = await signed({ ...over });
      expect(code(() => chooseWinner(stale, v2low))).toBe('malformed');
    }
  });

  it('never lets an invalid candidate win, with or without a guard', () => {
    const invalid = [
      { version: 0 },
      { version: MAX_VERSION + 1 },
      { version: 1.5 },
      { devSeq: 0 },
      { epoch: -1 },
      { authorDeviceId: LOW.toUpperCase() },
      { prevHash: new Uint8Array(31) },
      { format: 0 },
      { format: 32_768 },
    ];
    for (const over of invalid)
      for (const guard of [undefined, v1])
        expect(code(() => chooseWinner({ ...v2low, ...over }, guard))).toBe('malformed');
  });
});
