import {
  PICKLE_VERSION,
  pickle,
  unpickle,
  type DeviceKeyStore,
  type PickledKeys,
  type PickleOwner,
} from '@moneta/crypto';
import { GENERATION, type Guard, type KeyValueStore, type StoredValue } from './idb-store';

const PICKLE = 'pickle';
const WRAPPED_KEY = 'pickle-key';
const KEY_LENGTH = 32;
const NONCE_LENGTH = 24;

export class VaultError extends Error {
  override readonly name = 'VaultError';
}

export class VaultStaleError extends Error {
  override readonly name = 'VaultStaleError';
}

function revision(blob: Uint8Array): string {
  if (blob[0] !== PICKLE_VERSION || blob.length < 1 + NONCE_LENGTH)
    throw new VaultError('Invalid pickle format');
  return Array.from(blob.subarray(1, 1 + NONCE_LENGTH), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

export class PickleVault {
  private constructor(
    private readonly keyStore: DeviceKeyStore,
    private readonly store: KeyValueStore,
    private readonly guard: Guard,
    private readonly randomKey: () => Uint8Array,
  ) {}

  static async create({
    keyStore,
    store,
    randomKey,
  }: {
    keyStore: DeviceKeyStore;
    store: KeyValueStore;
    randomKey: () => Uint8Array;
  }): Promise<PickleVault> {
    const generation = await store.get(GENERATION);
    if (typeof generation !== 'string') throw new VaultError('Missing key store generation');
    return new PickleVault(keyStore, store, [GENERATION, generation], randomKey);
  }

  async save(
    keys: PickledKeys,
    owner: PickleOwner,
    expectedRevision: string | null,
  ): Promise<string> {
    const matches = (value: StoredValue | undefined) =>
      value === undefined
        ? expectedRevision === null
        : value instanceof Uint8Array && revision(value) === expectedRevision;
    if (!(await this.#isCurrent()) || !matches(await this.store.get(PICKLE))) {
      throw new VaultStaleError('Pickle revision or key store generation changed');
    }
    let wrapped = await this.store.get(WRAPPED_KEY);
    let blob: Uint8Array;
    try {
      if (wrapped === undefined) {
        if (expectedRevision !== null) throw new VaultStaleError('Wrapped pickle key was removed');
        const candidate = this.randomKey();
        try {
          if (candidate.length !== KEY_LENGTH) throw new VaultError('Invalid pickle key length');
          await this.store.updateIf(
            this.guard,
            {
              [PICKLE]: (value) => {
                if (!matches(value)) throw new VaultStaleError('Pickle revision changed');
                return true;
              },
              [WRAPPED_KEY]: (value) => value === undefined,
            },
            { [WRAPPED_KEY]: await this.keyStore.wrap(candidate) },
          );
        } finally {
          candidate.fill(0);
        }
        wrapped = await this.store.get(WRAPPED_KEY);
        if (wrapped === undefined) throw new VaultStaleError('Wrapped pickle key was removed');
      }
      const key = await this.#unwrap(wrapped);
      try {
        blob = pickle(key, keys, owner);
      } finally {
        key.fill(0);
      }
    } catch (cause) {
      if (!(await this.#isCurrent())) throw new VaultStaleError('Key store generation changed');
      if (cause instanceof VaultStaleError || cause instanceof VaultError) throw cause;
      throw new VaultError('Cannot seal pickle', { cause });
    }

    const sameWrap = (value: StoredValue | undefined) =>
      wrapped instanceof Uint8Array &&
      value instanceof Uint8Array &&
      value.length === wrapped.length &&
      wrapped.every((byte, index) => byte === value[index]);
    const checks = { [PICKLE]: matches, [WRAPPED_KEY]: sameWrap };
    if (!(await this.store.updateIf(this.guard, checks, { [PICKLE]: blob }))) {
      throw new VaultStaleError('Pickle revision, wrapped key or key store generation changed');
    }
    return revision(blob);
  }

  async load(owner: PickleOwner): Promise<{ keys: PickledKeys; revision: string } | undefined> {
    const blob = await this.store.get(PICKLE);
    if (blob === undefined) return undefined;
    if (!(blob instanceof Uint8Array)) throw new VaultError('Invalid pickle format');
    const currentRevision = revision(blob);
    const key = await this.#unwrap(await this.store.get(WRAPPED_KEY));
    try {
      if (!(await this.#isCurrent())) throw new VaultError('Key store generation changed');
      return { keys: unpickle(key, blob, owner), revision: currentRevision };
    } catch (cause) {
      throw new VaultError('Cannot open pickle', { cause });
    } finally {
      key.fill(0);
    }
  }

  async wipe(): Promise<void> {
    await this.store.updateIf(this.guard, {}, {}, [PICKLE, WRAPPED_KEY]);
  }

  async #isCurrent(): Promise<boolean> {
    return (await this.store.get(this.guard[0])) === this.guard[1];
  }

  async #unwrap(wrapped: StoredValue | undefined): Promise<Uint8Array> {
    if (!(wrapped instanceof Uint8Array)) throw new VaultError('Invalid wrapped pickle key');
    let key: Uint8Array;
    try {
      key = await this.keyStore.unwrap(wrapped);
    } catch (cause) {
      throw new VaultError('Cannot unwrap pickle key', { cause });
    }
    if (key.length !== KEY_LENGTH) {
      key.fill(0);
      throw new VaultError('Invalid pickle key length');
    }
    return key;
  }
}
