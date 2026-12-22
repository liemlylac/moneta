import { z } from 'zod';
import { base64urlBytes } from './encoding.js';

export const MAX_VERSION = 2 ** 31 - 1;

const CanonicalUuid = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const DevSeq = z.number().int().safe().min(1);

// Keyed by canonical device_id; the only bound is limits.max_record_size (crypto-spec § Records).
export const Seen = z.record(CanonicalUuid, DevSeq);

export const KeyringHead = z
  .object({
    recordId: CanonicalUuid,
    version: z.number().int().min(1).max(MAX_VERSION),
    hash: base64urlBytes(32),
  })
  .strict();

// `payload` is `null` exactly when `deleted` is true (crypto-spec § Records); kinds are checked later.
export const RecordInner = z
  .object({
    payload: z.unknown(),
    deleted: z.boolean(),
    seen: Seen,
    keyringHead: KeyringHead.nullable(),
  })
  .strict()
  .refine((inner) => inner.payload !== undefined && (inner.payload === null) === inner.deleted, {
    message: 'payload is required, and null exactly when deleted is true',
    path: ['payload'],
  });

export const CheckpointPayload = z
  .object({ kind: z.literal('checkpoint'), floors: z.record(CanonicalUuid, DevSeq) })
  .strict();

export type Seen = z.infer<typeof Seen>;
export type KeyringHead = z.infer<typeof KeyringHead>;
export type RecordInner = z.infer<typeof RecordInner>;
export type CheckpointPayload = z.infer<typeof CheckpointPayload>;
