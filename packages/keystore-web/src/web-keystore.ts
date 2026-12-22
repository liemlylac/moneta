import {
  jwkFromPublicKey,
  KeyStoreError,
  type DeviceKeyStore,
  type PublicKeyJwk,
} from '@moneta/crypto';
import type { KeyValueStore } from './idb-store';

const WRAP_KEY = 'hwk';
const PUBLIC_KEY = 'dsk-public';
const privateKeyName = (jwk: PublicKeyJwk) => `dsk-private:${jwk.x}`;

const WRAP_VERSION = 0x02;
const IV_LENGTH = 12;
const WRAP_AAD = new TextEncoder().encode('moneta:hwk:v2');

const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' };
const AES = { name: 'AES-GCM', length: 256 };

function requireKey(
  value: unknown,
  algorithm: { name: string; namedCurve?: string; length?: number },
  usages: KeyUsage[],
): CryptoKey {
  if (value instanceof CryptoKey && !value.extractable) {
    const actual: { name: string; namedCurve?: string; length?: number } = value.algorithm;
    if (
      actual.name === algorithm.name &&
      actual.namedCurve === algorithm.namedCurve &&
      actual.length === algorithm.length &&
      usages.every((usage) => value.usages.includes(usage))
    ) {
      return value;
    }
  }
  throw new KeyStoreError(`missing or invalid ${algorithm.name} key`);
}

function parsePublicJwk(value: unknown): PublicKeyJwk {
  const jwk = (value ?? {}) as Partial<Record<keyof PublicKeyJwk, unknown>>;
  const isCoordinate = (c: unknown): c is string =>
    typeof c === 'string' && /^[A-Za-z0-9_-]{43}$/.test(c);
  if (jwk.kty !== 'EC' || jwk.crv !== 'P-256' || !isCoordinate(jwk.x) || !isCoordinate(jwk.y)) {
    throw new KeyStoreError('missing or invalid public key');
  }
  return { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y };
}

// Keys are read from the store on every call, so a wipe made by another tab takes effect here.
export class WebKeyStore implements DeviceKeyStore {
  readonly #store: KeyValueStore;
  #wiped = false;

  private constructor(store: KeyValueStore) {
    this.#store = store;
  }

  static async open({ store }: { store: KeyValueStore }): Promise<WebKeyStore> {
    if ((await store.get(WRAP_KEY)) === undefined) {
      const key = await globalThis.crypto.subtle.generateKey(AES, false, ['encrypt', 'decrypt']);
      // Never put(): another tab may already have wrapped data with its own key.
      await store.putIfAbsent(WRAP_KEY, key);
    }
    return new WebKeyStore(store);
  }

  async generateSigningKey(): Promise<PublicKeyJwk> {
    const pair = await globalThis.crypto.subtle.generateKey(ECDSA, false, ['sign', 'verify']);
    const raw = await globalThis.crypto.subtle.exportKey('raw', pair.publicKey);
    const jwk = jwkFromPublicKey(new Uint8Array(raw));
    // Each write follows its own check with no await between, so none can land after wipe().
    this.#requireLive();
    await this.#store.put(privateKeyName(jwk), pair.privateKey);
    this.#requireLive();
    // The public key record commits the identity: one atomic write decides between racing tabs.
    if (!(await this.#store.putIfAbsent(PUBLIC_KEY, { ...jwk }))) {
      await this.#store.delete(privateKeyName(jwk));
      throw new KeyStoreError('a signing key already exists');
    }
    return jwk;
  }

  async sign(data: Uint8Array): Promise<Uint8Array> {
    const jwk = await this.publicKey();
    const key = requireKey(await this.#store.get(privateKeyName(jwk)), ECDSA, ['sign']);
    const algorithm = { name: 'ECDSA', hash: 'SHA-256' };
    const copy = new Uint8Array(data);
    return new Uint8Array(await globalThis.crypto.subtle.sign(algorithm, key, copy));
  }

  async publicKey(): Promise<PublicKeyJwk> {
    this.#requireLive();
    return parsePublicJwk(await this.#store.get(PUBLIC_KEY));
  }

  async wrap(plain: Uint8Array): Promise<Uint8Array> {
    const key = await this.#wrapKey();
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_LENGTH));
    const algorithm = { name: 'AES-GCM', iv, additionalData: WRAP_AAD };
    const ciphertext = await globalThis.crypto.subtle.encrypt(
      algorithm,
      key,
      new Uint8Array(plain),
    );
    const blob = new Uint8Array(1 + IV_LENGTH + ciphertext.byteLength);
    blob[0] = WRAP_VERSION;
    blob.set(iv, 1);
    blob.set(new Uint8Array(ciphertext), 1 + IV_LENGTH);
    return blob;
  }

  async unwrap(wrapped: Uint8Array): Promise<Uint8Array> {
    const key = await this.#wrapKey();
    if (wrapped[0] !== WRAP_VERSION) throw new KeyStoreError('unknown wrap format');
    const blob = new Uint8Array(wrapped);
    const iv = blob.subarray(1, 1 + IV_LENGTH);
    const algorithm = { name: 'AES-GCM', iv, additionalData: WRAP_AAD };
    try {
      const ciphertext = blob.subarray(1 + IV_LENGTH);
      return new Uint8Array(await globalThis.crypto.subtle.decrypt(algorithm, key, ciphertext));
    } catch (cause) {
      throw new KeyStoreError('cannot unwrap', { cause });
    }
  }

  securityLevel(): 'software' {
    return 'software';
  }

  async wipe(): Promise<void> {
    this.#wiped = true;
    await this.#store.clear();
  }

  async #wrapKey(): Promise<CryptoKey> {
    this.#requireLive();
    return requireKey(await this.#store.get(WRAP_KEY), AES, ['encrypt', 'decrypt']);
  }

  #requireLive(): void {
    if (this.#wiped) throw new KeyStoreError('key store was wiped');
  }
}
