import { Envelope, fromBase64url, RecordStub, toBase64url } from '@moneta/schema';
import { z } from 'zod';
import { PushRecord } from './sync.js';

interface SignedHeader {
  spaceId: string;
  recordId: string;
  epoch: number;
  schemaVersion: number;
  format: number;
  authorDeviceId: string;
  version: number;
  devSeq: number;
  prevHash: Uint8Array;
  nonce: Uint8Array;
  signature: Uint8Array;
}

export interface RecordBytes extends SignedHeader {
  ciphertext: Uint8Array;
}

export interface StubBytes extends SignedHeader {
  ciphertextHash: Uint8Array;
}

export function encodePushRecord(record: RecordBytes, deleted: boolean): PushRecord {
  const { spaceId, recordId, epoch, schemaVersion, format } = record;
  const { authorDeviceId, version, devSeq } = record;
  return PushRecord.parse({
    ...{ spaceId, recordId, epoch, schemaVersion, format, authorDeviceId, version, devSeq },
    prevHash: toBase64url(record.prevHash),
    nonce: toBase64url(record.nonce),
    ciphertext: toBase64url(record.ciphertext),
    signature: toBase64url(record.signature),
    deleted,
  });
}

export type Decoded<T> = { ok: true; record: T } | { ok: false; reason: 'malformed' };

// The schemas below have already checked that every byte field is canonical base64url.
const bytes = (text: string) => fromBase64url(text) as Uint8Array;

function signedHeader(wire: PushRecord | Envelope | RecordStub): SignedHeader {
  const { spaceId, recordId, epoch, schemaVersion, format } = wire;
  const { authorDeviceId, version, devSeq } = wire;
  return {
    ...{ spaceId, recordId, epoch, schemaVersion, format, authorDeviceId, version, devSeq },
    prevHash: bytes(wire.prevHash),
    nonce: bytes(wire.nonce),
    signature: bytes(wire.signature),
  };
}

const WithCiphertext = z.union([Envelope, PushRecord]);

/** Reads a pulled row entry or a pushed record. */
export function decodeRecord(value: unknown): Decoded<RecordBytes> {
  const { success, data } = WithCiphertext.safeParse(value);
  if (!success) return { ok: false, reason: 'malformed' };
  return { ok: true, record: { ...signedHeader(data), ciphertext: bytes(data.ciphertext) } };
}

export function decodeStub(value: unknown): Decoded<StubBytes> {
  const { success, data } = RecordStub.safeParse(value);
  if (!success) return { ok: false, reason: 'malformed' };
  const ciphertextHash = bytes(data.ciphertextHash);
  return { ok: true, record: { ...signedHeader(data), ciphertextHash } };
}
