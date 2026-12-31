import { z } from 'zod';
import { base64urlBytes, base64urlBytesMatching } from './encoding.js';
import { DeviceCert } from './identity.js';
import { MAX_VERSION } from './record.js';

const UuidV7 = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
const Sequence = z.number().int().min(1);
const PositiveSmallInt = z.number().int().min(1).max(32767);
const Timestamp = z.iso.datetime({ precision: 3 });

const sharedColumns = {
  spaceId: UuidV7,
  recordId: UuidV7,
  seq: Sequence,
  epoch: z
    .number()
    .int()
    .min(0)
    .max(2 ** 31 - 1),
  schemaVersion: PositiveSmallInt,
  format: PositiveSmallInt,
  authorDeviceId: DeviceCert.shape.deviceId,
  version: z.number().int().min(1).max(MAX_VERSION),
  devSeq: Sequence,
  prevHash: base64urlBytes(32),
  nonce: base64urlBytes(24),
  signature: base64urlBytes(64),
};

export const Envelope = z
  .object({
    ...sharedColumns,
    ciphertext: base64urlBytesMatching(
      (n) => n > 16 && (n - 16) % 256 === 0,
      '16 + 256·k bytes (k ≥ 1)',
    ),
    updatedAt: Timestamp,
    deletedAt: Timestamp.nullable(),
  })
  .strict();

export const RecordStub = z
  .object({
    ...sharedColumns,
    ciphertextHash: base64urlBytes(32),
    supersededAt: Timestamp,
  })
  .strict();

export type Envelope = z.infer<typeof Envelope>;
export type RecordStub = z.infer<typeof RecordStub>;
