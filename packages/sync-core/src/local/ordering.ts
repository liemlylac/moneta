import { checkRollback, recordAad, RecordError, recordSigningInput } from '@moneta/crypto';
import type { RecordHeader } from '@moneta/crypto';

export type Copy = RecordHeader & { format: number };

// What record_versions holds: enough to order a later copy without the accepted one.
export type VersionKey = Pick<RecordHeader, 'spaceId' | 'recordId' | 'version' | 'authorDeviceId'>;

// `equal` is the same (version, author) only; the content may still differ.
export type Choice = 'wins' | 'equal' | 'losing' | 'older';

// sync-protocol § Conflicts: positive when `a` wins. `format`, seq and clocks play no part.
export function compareCopies(a: VersionKey, b: VersionKey): number {
  if (a.spaceId !== b.spaceId || a.recordId !== b.recordId) throw new RecordError('malformed');
  if (a.version !== b.version) return a.version - b.version;
  if (a.authorDeviceId === b.authorDeviceId) return 0;
  // Canonical UUIDs are lowercase ASCII, so string order is byte order; the lower one wins.
  return a.authorDeviceId < b.authorDeviceId ? 1 : -1;
}

// The caller advances its guard only on `wins`.
export function chooseWinner(candidate: Copy, highest: VersionKey | undefined): Choice {
  // Throws `malformed` on any header field or format outside the ranges crypto signs.
  const none = new Uint8Array(0);
  recordSigningInput(candidate.format, recordAad(candidate), none, none);
  if (highest === undefined) return 'wins';

  const order = compareCopies(candidate, highest);
  try {
    checkRollback(highest.version, candidate.version);
  } catch (error) {
    if (error instanceof RecordError && error.code === 'rollback') return 'older';
    throw error;
  }
  if (order === 0) return 'equal';
  return order > 0 ? 'wins' : 'losing';
}
