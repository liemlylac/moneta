import {
  jwkFromPublicKey,
  KeyStoreError,
  publicKeyFromJwk,
  verifyEs256,
  type DeviceKeyStore,
  type PublicKeyJwk,
} from '@moneta/crypto';
import type { KeyValueStore } from './idb-store';

// A random id per store lifetime: wipe() removes it and no later open() can bring it back.
const GENERATION = 'generation';
const WRAP_KEY = 'hwk';
const PUBLIC_KEY = 'dsk-public';
const PRIVATE_KEY = 'dsk-private';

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
  const parsed: PublicKeyJwk = { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y };
  const canonical = jwkFromPublicKey(publicKeyFromJwk(parsed));
  if (canonical.x !== parsed.x || canonical.y !== parsed.y) {
    throw new KeyStoreError('non-canonical public key');
  }
  return parsed;
}

const randomId = () =>
  Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');

// Keys are read on every call and only used while the store still holds this instance's generation.
export class WebKeyStore implements DeviceKeyStore {
  readonly #store: KeyValueStore;
  readonly #generation: string;
  #wiped = false;

  private constructor(store: KeyValueStore, generation: string) {
    this.#store = store;
    this.#generation = generation;
  }

  static async open({ store }: { store: KeyValueStore }): Promise<WebKeyStore> {
    let generation = await store.get(GENERATION);
    if (generation === undefined) {
      const key = await globalThis.crypto.subtle.generateKey(AES, false, ['encrypt', 'decrypt']);
      // One write, so a generation never exists without its wrap key; a racing open() wins or loses both.
      await store.putAllIfAbsent(GENERATION, { [GENERATION]: randomId(), [WRAP_KEY]: key });
      generation = await store.get(GENERATION);
    }
    if (typeof generation !== 'string') {
      throw new KeyStoreError('missing or invalid key store generation');
    }
    return new WebKeyStore(store, generation);
  }

  async generateSigningKey(): Promise<PublicKeyJwk> {
    const pair = await globalThis.crypto.subtle.generateKey(ECDSA, false, ['sign', 'verify']);
    const raw = await globalThis.crypto.subtle.exportKey('raw', pair.publicKey);
    const jwk = jwkFromPublicKey(new Uint8Array(raw));
    const records = { [PRIVATE_KEY]: pair.privateKey, [PUBLIC_KEY]: { ...jwk } };
    // No await between this check and the write, so none can start after this instance's wipe().
    this.#requireLive();
    const guard = [GENERATION, this.#generation] as const;
    if (!(await this.#store.putAllIfAbsent(PUBLIC_KEY, records, guard))) {
      await this.#read(PUBLIC_KEY);
      throw new KeyStoreError('a signing key already exists');
    }
    return jwk;
  }

  async sign(data: Uint8Array): Promise<Uint8Array> {
    return (await this.#signVerified(new Uint8Array(data))).signature;
  }

  async publicKey(): Promise<PublicKeyJwk> {
    const probe = new TextEncoder().encode('moneta:dsk-probe');
    return (await this.#signVerified(probe)).jwk;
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
    // A generation that is already gone took its records with it; anything stored now is newer.
    await this.#store.clearIf([GENERATION, this.#generation]);
  }

  async #wrapKey(): Promise<CryptoKey> {
    return requireKey(await this.#read(WRAP_KEY), AES, ['encrypt', 'decrypt']);
  }

  // Check after the read: a wiped generation never returns, so a match also covers the value read.
  async #read(name: string): Promise<unknown> {
    this.#requireLive();
    const value = await this.#store.get(name);
    if ((await this.#store.get(GENERATION)) !== this.#generation) {
      throw new KeyStoreError('key store was wiped');
    }
    this.#requireLive();
    return value;
  }

  // Verifying the signature proves the two stored halves still belong together.
  async #signVerified(data: Uint8Array<ArrayBuffer>) {
    const jwk = parsePublicJwk(await this.#read(PUBLIC_KEY));
    const key = requireKey(await this.#read(PRIVATE_KEY), ECDSA, ['sign']);
    const algorithm = { name: 'ECDSA', hash: 'SHA-256' };
    const signature = new Uint8Array(await globalThis.crypto.subtle.sign(algorithm, key, data));
    if (!verifyEs256(publicKeyFromJwk(jwk), data, signature)) {
      throw new KeyStoreError('the stored signing key pair does not match');
    }
    return { jwk, signature };
  }

  #requireLive(): void {
    if (this.#wiped) throw new KeyStoreError('key store was wiped');
  }
}
