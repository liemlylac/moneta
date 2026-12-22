import { describe, expect, it } from 'vitest';
import { Envelope, RecordStub, toBase64url } from '../src/index.js';

const bytes = (n: number) => toBase64url(new Uint8Array(n).fill(255));
const timestamp = '2026-08-11T09:12:00.123Z';

// Independent column lists from crypto-spec § Envelope (INVARIANT #1).
const records = {
  spaceId: '01938c2a-0000-7000-8000-0000000000e1',
  recordId: '01938c2a-0000-7000-8000-0000000000d1',
  seq: 1042,
  epoch: 3,
  schemaVersion: 1,
  format: 1,
  authorDeviceId: '01938c2a-0000-7000-8000-000000000001',
  version: 2,
  devSeq: 17,
  prevHash: bytes(32),
  nonce: bytes(24),
  ciphertext: bytes(272),
  signature: bytes(64),
  updatedAt: timestamp,
  deletedAt: null,
};

const recordStubs = {
  spaceId: '01938c2a-0000-7000-8000-0000000000e1',
  recordId: '01938c2a-0000-7000-8000-0000000000d1',
  version: 1,
  seq: 1043,
  epoch: 3,
  schemaVersion: 1,
  format: 1,
  authorDeviceId: '01938c2a-0000-7000-8000-000000000002',
  devSeq: 4,
  prevHash: bytes(32),
  nonce: bytes(24),
  ciphertextHash: bytes(32),
  signature: bytes(64),
  supersededAt: timestamp,
};

for (const [table, schema, entry] of [
  ['records', Envelope, records],
  ['record_stubs', RecordStub, recordStubs],
] as const) {
  describe(table, () => {
    const accepts = (field: string, value: unknown) =>
      schema.safeParse({ ...entry, [field]: value }).success;

    it('matches exactly the server columns and preserves their values', () => {
      expect(Object.keys(schema.shape).sort()).toEqual(Object.keys(entry).sort());
      expect(schema.parse(entry)).toEqual(entry);
    });

    it.each(Object.keys(entry))('requires %s', (field) => {
      const partial = { ...entry };
      Reflect.deleteProperty(partial, field);
      expect(schema.safeParse(partial).success).toBe(false);
      if (field !== 'deletedAt') expect(accepts(field, null)).toBe(false);
    });

    it.each(['amount', 'body', 'unknown', 'deleted'])('rejects extra field %s', (field) => {
      expect(accepts(field, 1)).toBe(false);
    });

    it.each(['spaceId', 'recordId', 'authorDeviceId'])(
      'requires canonical UUIDv7 for %s',
      (field) => {
        const id = records.recordId;
        expect(accepts(field, id.toUpperCase())).toBe(false);
        expect(accepts(field, id.replace('-7000-', '-4000-'))).toBe(false);
        expect(accepts(field, id.replace('-8000-', '-0000-'))).toBe(false);
        expect(accepts(field, 'invalid')).toBe(false);
      },
    );

    it.each([
      ['seq', 1, Number.MAX_SAFE_INTEGER],
      ['devSeq', 1, Number.MAX_SAFE_INTEGER],
      ['epoch', 0, 2 ** 31 - 1],
      ['version', 1, 2 ** 31 - 1],
      ['schemaVersion', 1, 32767],
      ['format', 1, 32767],
    ] as const)('bounds integer %s', (field, min, max) => {
      expect(accepts(field, min)).toBe(true);
      expect(accepts(field, max)).toBe(true);
      for (const value of [min - 1, max + 1, 1.5, '1']) {
        expect(accepts(field, value)).toBe(false);
      }
    });

    const lengths: [string, number][] = [
      ['prevHash', 32],
      ['nonce', 24],
      ['signature', 64],
    ];
    if (table === 'record_stubs') lengths.push(['ciphertextHash', 32]);
    it.each(lengths)('checks the encoding and byte length of %s', (field, length) => {
      expect(accepts(field, bytes(length - 1))).toBe(false);
      expect(accepts(field, bytes(length + 1))).toBe(false);
      expect(accepts(field, bytes(length).replace('_', '/'))).toBe(false);
    });

    const timestamps = table === 'records' ? ['updatedAt', 'deletedAt'] : ['supersededAt'];
    it.each(timestamps)('requires UTC milliseconds for %s', (field) => {
      expect(accepts(field, timestamp)).toBe(true);
      expect(accepts(field, '2026-02-30T09:12:00.123Z')).toBe(false);
      expect(accepts(field, '2026-08-11T09:12:00Z')).toBe(false);
      expect(accepts(field, '2026-08-11T09:12:00.123+01:00')).toBe(false);
    });
  });
}

it('keeps rows and stubs mutually exclusive', () => {
  expect(Envelope.safeParse({ ...records, ciphertextHash: bytes(32) }).success).toBe(false);
  expect(RecordStub.safeParse({ ...recordStubs, ciphertext: bytes(272) }).success).toBe(false);
});

it('requires canonical base64url of one or more 256-byte blocks plus the tag', () => {
  const accepts = (ciphertext: string) => Envelope.safeParse({ ...records, ciphertext }).success;
  expect(accepts(bytes(528))).toBe(true);
  for (const n of [0, 16, 256, 271, 273, 527, 529]) expect(accepts(bytes(n))).toBe(false);
  expect(accepts(records.ciphertext + '=')).toBe(false);
  expect(accepts(records.ciphertext.replace('_', '/'))).toBe(false);
});
