import type { Envelope } from '@moneta/schema';

/** Highest version wins, with ties going to the bytewise lowest authorDeviceId. */
export function resolveConflict(local: Envelope, remote: Envelope): Envelope {
  throw new Error('not implemented');
}
