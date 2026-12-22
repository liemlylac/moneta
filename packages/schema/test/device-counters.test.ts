import { expect, it } from 'vitest';
import { CheckpointPayload, RecordInner, RecordPayload, Seen } from '../src/index.js';

const DEVICE = '01938c2a-0000-7000-8000-0000000000d1';
const withProtoKey: unknown = JSON.parse(`{"__proto__":1,"${DEVICE}":3}`);

it('accepts counters keyed by device id', () => {
  expect(Seen.parse({ [DEVICE]: 3 })).toEqual({ [DEVICE]: 3 });
});

it('rejects a __proto__ key instead of dropping it', () => {
  const checkpoint = { kind: 'checkpoint', floors: withProtoKey };
  const inner = { payload: null, deleted: true, seen: withProtoKey, keyringHead: null };
  expect(Seen.safeParse(withProtoKey).success).toBe(false);
  expect(CheckpointPayload.safeParse(checkpoint).success).toBe(false);
  expect(RecordPayload.safeParse(checkpoint).success).toBe(false);
  expect(RecordInner.safeParse(inner).success).toBe(false);
});

it.each([null, 'text', 1, []])('rejects %j', (value) => {
  expect(Seen.safeParse(value).success).toBe(false);
});
