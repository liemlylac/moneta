import { open } from './aead.js';
import { ES256_SIGNATURE_LENGTH } from './device-keystore.js';
import type { UserRef } from './identity.js';
import { kPub, parseKeyringPayload, type EpochPayload } from './keyring.js';
import { parseInner } from './record-inner.js';
import { recordAad, RECORD_FORMAT, type RecordEnvelope } from './records.js';

// Unverified user hints for key-directory discovery only.
export function epochMemberHints(record: RecordEnvelope): UserRef[] {
  try {
    if (record.format !== RECORD_FORMAT || record.signature.length !== ES256_SIGNATURE_LENGTH)
      return [];
    const { spaceId, nonce, ciphertext } = record;
    const plaintext = open(kPub(spaceId), nonce, ciphertext, recordAad(record));
    const epoch = parseKeyringPayload(parseInner(plaintext).payload, 'k_pub') as EpochPayload;
    return epoch.sealed.map(({ userId, serverName }) => ({ userId, serverName }));
  } catch {
    return [];
  }
}
