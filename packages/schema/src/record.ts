import { z } from 'zod';
import { base64urlBytes } from './encoding.js';

export const MAX_VERSION = 2 ** 31 - 1;

const CanonicalUuid = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const DevSeq = z.number().int().min(1);

// z.record drops a `__proto__` key without an issue, which would hide part of a signed payload.
const hasNoProtoKey = (value: unknown) =>
  typeof value !== 'object' || value === null || !Object.hasOwn(value, '__proto__');

// Keyed by canonical device_id; the only bound is limits.max_record_size (crypto-spec § Records).
const DeviceCounters = z
  .unknown()
  .refine(hasNoProtoKey, 'unexpected key __proto__')
  .pipe(z.record(CanonicalUuid, DevSeq));

export const Seen = DeviceCounters;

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
  .object({ kind: z.literal('checkpoint'), floors: DeviceCounters })
  .strict();

export type Seen = z.infer<typeof Seen>;
export type KeyringHead = z.infer<typeof KeyringHead>;
export type RecordInner = z.infer<typeof RecordInner>;
export type CheckpointPayload = z.infer<typeof CheckpointPayload>;
