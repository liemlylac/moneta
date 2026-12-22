import { randomBytes } from '@noble/hashes/utils.js';
import { KEY_LENGTH } from './aead.js';

export * from './device-keystore.js';
export * from './identity.js';
export * from './server-key.js';
export * from './records.js';
export * from './hpke.js';
export * from './sas.js';
export * from './ephemeral.js';
export { MemoryKeyStore } from './testing/memory-keystore.js';

export function generateSpaceKey(): Uint8Array {
  return randomBytes(KEY_LENGTH);
}
