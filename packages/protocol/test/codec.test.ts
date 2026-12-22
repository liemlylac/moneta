import type { RecordEnvelope, StubEnvelope } from '@moneta/crypto';
import { toBase64url } from '@moneta/schema';
import { expect, expectTypeOf, it } from 'vitest';
import { decodeRecord, decodeStub, encodePushRecord } from '../src/index.js';
import type { RecordBytes, StubBytes } from '../src/index.js';

const fill = (n: number, value: number) => new Uint8Array(n).fill(value);
const id = (n: number) => `01938c2a-0000-7000-8000-00000000000${String(n)}`;
const header = {
  ...{ spaceId: id(1), recordId: id(2), authorDeviceId: id(3), epoch: 4, schemaVersion: 5 },
  ...{ format: 6, version: 7, devSeq: 8 },
  ...{ prevHash: fill(32, 1), nonce: fill(24, 2), signature: fill(64, 3) },
};
const record: RecordBytes = { ...header, ciphertext: fill(272, 4) };
const wire = encodePushRecord(record, true);
const at = '2026-08-11T09:12:00.000Z';
const { deleted: _deleted, ...columns } = wire;
const row = { ...columns, seq: 1, updatedAt: at, deletedAt: null };
const { ciphertext: _ciphertext, ...rest } = columns;
const stub = { ...rest, seq: 2, ciphertextHash: toBase64url(fill(32, 5)), supersededAt: at };
const malformed = { ok: false, reason: 'malformed' };

it('matches the byte forms of packages/crypto', () => {
  expectTypeOf<RecordBytes>().toExtend<RecordEnvelope>();
  expectTypeOf<RecordEnvelope>().toExtend<RecordBytes>();
  expectTypeOf<StubBytes>().toExtend<StubEnvelope>();
  expectTypeOf<StubEnvelope>().toExtend<StubBytes>();
});

it('round-trips a pushed record, a row and a stub', () => {
  expect(wire.deleted).toBe(true);
  expect(wire.nonce).toBe(toBase64url(record.nonce));
  expect(decodeRecord(wire)).toEqual({ ok: true, record });
  expect(decodeRecord(row)).toEqual({ ok: true, record });
  const bytes = { ...header, ciphertextHash: fill(32, 5) };
  expect(decodeStub(stub)).toEqual({ ok: true, record: bytes });
  expect(encodePushRecord({ ...record, ...{ seq: 9 } }, false)).not.toHaveProperty('seq');
});

it('throws when encoding a record the wire cannot carry', () => {
  expect(() => encodePushRecord({ ...record, nonce: fill(23, 0) }, false)).toThrow();
});

it.each([
  ...[
    ['prevHash', 31],
    ['nonce', 25],
    ['signature', 63],
    ['ciphertext', 16],
  ],
  ...[
    ['ciphertext', 273],
    ['ciphertextHash', 33],
  ],
] as [string, number][])('rejects %s of %s bytes', (field, length) => {
  const value = toBase64url(fill(length, 0));
  if (field !== 'ciphertextHash')
    expect(decodeRecord({ ...row, [field]: value })).toEqual(malformed);
  if (field !== 'ciphertext') expect(decodeStub({ ...stub, [field]: value })).toEqual(malformed);
});

it('rejects non-canonical base64url, the other table and non-objects', () => {
  // 32 zero bytes end in "A"; "B" decodes to the same bytes.
  for (const prevHash of [`${'A'.repeat(42)}B`, `${'A'.repeat(43)}=`, '+'.repeat(43)]) {
    expect(decodeRecord({ ...row, prevHash })).toEqual(malformed);
    expect(decodeStub({ ...stub, prevHash })).toEqual(malformed);
  }
  for (const value of [stub, null, 'x']) expect(decodeRecord(value)).toEqual(malformed);
  for (const value of [row, null, 'x']) expect(decodeStub(value)).toEqual(malformed);
});
