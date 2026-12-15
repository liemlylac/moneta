import { p256 } from '@noble/curves/nist.js';
import { concatBytes, randomBytes } from '@noble/hashes/utils.js';
import { NONCE_LENGTH, open, seal } from '../aead.js';
import {
  jwkFromPublicKey,
  KeyStoreError,
  type DeviceKeyStore,
  type PublicKeyJwk,
} from '../device-keystore.js';

const EMPTY = new Uint8Array(0);

/** Test-only software key store: keys live in process memory and die with the instance. */
export class MemoryKeyStore implements DeviceKeyStore {
  #signingKey: Uint8Array | undefined;
  readonly #wrapKey = randomBytes(32);

  async generateSigningKey(): Promise<PublicKeyJwk> {
    this.#signingKey = p256.utils.randomSecretKey();
    return await this.publicKey();
  }

  async sign(data: Uint8Array): Promise<Uint8Array> {
    return p256.sign(data, this.#requireKey());
  }

  async publicKey(): Promise<PublicKeyJwk> {
    return jwkFromPublicKey(p256.getPublicKey(this.#requireKey(), false));
  }

  async wrap(plain: Uint8Array): Promise<Uint8Array> {
    const { nonce, ciphertext } = seal(this.#wrapKey, plain, EMPTY);
    return concatBytes(nonce, ciphertext);
  }

  async unwrap(wrapped: Uint8Array): Promise<Uint8Array> {
    const nonce = wrapped.subarray(0, NONCE_LENGTH);
    return open(this.#wrapKey, nonce, wrapped.subarray(NONCE_LENGTH), EMPTY);
  }

  securityLevel(): 'software' {
    return 'software';
  }

  #requireKey(): Uint8Array {
    if (this.#signingKey === undefined) throw new KeyStoreError('no signing key generated');
    return this.#signingKey;
  }
}
