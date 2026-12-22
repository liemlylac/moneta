import { publicKeyFromJwk, KeyStoreError, verifyEs256, type PublicKeyJwk } from '@moneta/crypto';
import { openIdbStore, WebKeyStore, type KeyValueStore } from '@moneta/keystore-web';
import { createMemoryStore } from '@moneta/keystore-web/testing';
import { IDBFactory } from 'fake-indexeddb';
import { assert, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
});

const data = Uint8Array.of(1, 2, 3);
const openIdb = () => openIdbStore({ dbName: 'device' });

async function setup(store: KeyValueStore = createMemoryStore()) {
  const keys = await WebKeyStore.open({ store });
  const jwk = await keys.generateSigningKey();
  return { store, keys, jwk };
}

const verifies = (jwk: PublicKeyJwk, signature: Uint8Array, message = data) =>
  verifyEs256(publicKeyFromJwk(jwk), message, signature);

async function rejectsAll(keys: WebKeyStore, blob: Uint8Array) {
  const calls = [keys.sign(data), keys.publicKey(), keys.wrap(data), keys.unwrap(blob)];
  const failed = { status: 'rejected', reason: expect.any(KeyStoreError) as unknown };
  expect(await Promise.allSettled(calls)).toEqual(calls.map(() => failed));
}

describe.each(['memory', 'indexedDB'])('WebKeyStore over %s', (backend) => {
  const newStore = async () => (backend === 'memory' ? createMemoryStore() : openIdb());

  it('signs raw ES256 with one key that it refuses to replace', async () => {
    const store = await newStore();
    const keys = await WebKeyStore.open({ store });
    await expect(keys.sign(data)).rejects.toBeInstanceOf(KeyStoreError);
    await expect(keys.publicKey()).rejects.toBeInstanceOf(KeyStoreError);
    expect(await keys.unwrap(await keys.wrap(data))).toEqual(data);
    const jwk = await keys.generateSigningKey();
    await expect(keys.generateSigningKey()).rejects.toBeInstanceOf(KeyStoreError);
    const signature = await keys.sign(data);
    expect(signature).toHaveLength(64);
    expect(verifies(jwk, signature)).toBe(true);
    expect(verifies(jwk, signature, Uint8Array.of(9))).toBe(false);
    expect(await keys.publicKey()).toEqual(jwk);
    expect(Object.keys(await keys.publicKey()).sort()).toEqual(['crv', 'kty', 'x', 'y']);
    expect(keys.securityLevel()).toBe('software');
    await store.put('dsk-public', { ...jwk, ext: true });
    expect(await keys.publicKey()).toEqual(jwk);
  });

  it('keeps one key when two instances generate at once', async () => {
    const store = await newStore();
    const first = await WebKeyStore.open({ store });
    const second = await WebKeyStore.open({ store });
    const remove = vi.spyOn(store, 'delete');
    const results = await Promise.allSettled([
      first.generateSigningKey(),
      second.generateSigningKey(),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const winner = results.find((r) => r.status === 'fulfilled');
    const loser = results.find((r) => r.status === 'rejected');
    expect.assert(winner && loser);
    expect(loser.reason).toBeInstanceOf(KeyStoreError);
    for (const keys of [first, second]) {
      expect(await keys.publicKey()).toEqual(winner.value);
      expect(verifies(winner.value, await keys.sign(data))).toBe(true);
    }
    expect(remove).toHaveBeenCalledOnce();
    expect(remove).not.toHaveBeenCalledWith(`dsk-private:${winner.value.x}`);
  });

  it('keeps the winning wrap key when another open() writes late', async () => {
    const store = await newStore();
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let reached = () => {};
    const writing = new Promise<void>((resolve) => (reached = resolve));
    const late: KeyValueStore = {
      ...store,
      put: async (key, value) => {
        reached();
        await gate;
        await store.put(key, value);
      },
      putIfAbsent: async (key, value) => {
        reached();
        await gate;
        return store.putIfAbsent(key, value);
      },
    };
    const slow = WebKeyStore.open({ store: late });
    await writing;
    const fast = await WebKeyStore.open({ store });
    const blob = await fast.wrap(data);
    release();
    expect(await (await slow).unwrap(blob)).toEqual(data);
  });

  it('wipes every record and stays unusable', async () => {
    const { store, keys, jwk } = await setup(await newStore());
    const other = await WebKeyStore.open({ store });
    const blob = await keys.wrap(data);
    await store.put('pickle', blob);
    await keys.wipe();
    expect(await store.get('pickle')).toBeUndefined();
    await rejectsAll(keys, blob);
    await expect(keys.generateSigningKey()).rejects.toBeInstanceOf(KeyStoreError);
    await rejectsAll(other, blob);

    const fresh = await WebKeyStore.open({ store });
    await expect(fresh.publicKey()).rejects.toBeInstanceOf(KeyStoreError);
    await expect(fresh.unwrap(blob)).rejects.toBeInstanceOf(KeyStoreError);
    expect(await fresh.generateSigningKey()).not.toEqual(jwk);
    await rejectsAll(keys, blob);
  });
});

it('keeps identity and wrapped data across a reopen', async () => {
  const first = await openIdb();
  const { keys, jwk } = await setup(first);
  const blob = await keys.wrap(data);
  first.close();
  const reopened = await WebKeyStore.open({ store: await openIdb() });
  expect(await reopened.publicKey()).toEqual(jwk);
  expect(await reopened.unwrap(blob)).toEqual(data);
  expect(verifies(jwk, await reopened.sign(data))).toBe(true);
});

it('writes a versioned AES-GCM blob with a fresh IV and the HWK label', async () => {
  const { store, keys } = await setup();
  const plain = new Uint8Array(200_000).fill(7);
  const blob = await keys.wrap(plain);
  const again = await keys.wrap(plain);
  expect(blob).toHaveLength(1 + 12 + plain.length + 16);
  expect(blob[0]).toBe(0x02);
  expect(again.subarray(1, 13)).not.toEqual(blob.subarray(1, 13));
  const key = await store.get<CryptoKey>('hwk');
  expect.assert(key);
  const algorithm = {
    name: 'AES-GCM',
    iv: blob.slice(1, 13),
    additionalData: new TextEncoder().encode('moneta:hwk:v2'),
  };
  const opened = await crypto.subtle.decrypt(algorithm, key, blob.slice(13));
  expect(new Uint8Array(opened)).toEqual(plain);
});

it('rejects every malformed or foreign blob with KeyStoreError', async () => {
  const { keys } = await setup();
  const blob = await keys.wrap(data);
  const flip = (index: number) => blob.map((b, i) => (i === index ? b ^ 1 : b));
  const foreign = await (await WebKeyStore.open({ store: createMemoryStore() })).wrap(data);
  const bad = [
    flip(0),
    flip(1),
    flip(13),
    flip(blob.length - 1),
    foreign,
    ...[0, 1, 13, 28].map((length) => blob.slice(0, length)),
  ];
  for (const wrapped of bad) {
    await expect(keys.unwrap(wrapped)).rejects.toBeInstanceOf(KeyStoreError);
  }
});

it('exposes no private or wrap key bytes', async () => {
  const { store, keys, jwk } = await setup();
  for (const name of [`dsk-private:${jwk.x}`, 'hwk']) {
    const key = await store.get<CryptoKey>(name);
    expect.assert(key);
    for (const format of ['pkcs8', 'raw', 'jwk'] as const) {
      await expect(crypto.subtle.exportKey(format, key)).rejects.toThrow();
    }
  }
  expect(Reflect.ownKeys(keys)).toEqual([]);
});

it.each([
  ['while the key is generated', undefined],
  ['between the two writes', 'put'],
] as const)('leaves nothing behind when wiped %s', async (_, during) => {
  const store = createMemoryStore();
  const written = new Set<string>();
  let wiping: Promise<void> | undefined;
  const keys: WebKeyStore = await WebKeyStore.open({
    store: {
      ...store,
      put: async (key, value) => {
        written.add(key);
        await store.put(key, value);
        if (during) wiping = keys.wipe();
      },
      putIfAbsent: async (key, value) => {
        written.add(key);
        return store.putIfAbsent(key, value);
      },
    },
  });
  const generating = keys.generateSigningKey();
  if (!during) wiping = keys.wipe();
  await expect(generating).rejects.toBeInstanceOf(KeyStoreError);
  await wiping;
  for (const key of written) expect(await store.get(key)).toBeUndefined();
});

it('rejects a wipe whose clear fails and can retry it', async () => {
  const store = createMemoryStore();
  const failure = new Error('clear failed');
  const clear = vi.fn(() => store.clear()).mockRejectedValueOnce(failure);
  const { keys } = await setup({ ...store, clear });
  await expect(keys.wipe()).rejects.toBe(failure);
  await expect(keys.publicKey()).rejects.toBeInstanceOf(KeyStoreError);
  await keys.wipe();
  expect(await store.get('dsk-public')).toBeUndefined();
});

it('propagates store failures from open(), generate and sign', async () => {
  const failure = new Error('store failed');
  for (const method of ['get', 'put', 'putIfAbsent'] as const) {
    const store = createMemoryStore();
    const keys = await WebKeyStore.open({ store });
    vi.spyOn(store, method).mockRejectedValue(failure);
    await expect(keys.generateSigningKey().then(() => keys.sign(data))).rejects.toBe(failure);
    await store.clear();
    if (method !== 'put') await expect(WebKeyStore.open({ store })).rejects.toBe(failure);
  }
});

const aesKey = (length: number, usages: KeyUsage[], name = 'AES-GCM') =>
  crypto.subtle.generateKey({ name, length }, false, usages);
const ecKey = async (namedCurve: string, extractable = false) =>
  crypto.subtle.generateKey({ name: 'ECDSA', namedCurve }, extractable, ['sign', 'verify']);

// Returned by get() directly, so records that the store's own guard refuses are covered too.
it.each([
  ['dsk-private', 'an AES key', () => aesKey(256, ['encrypt', 'decrypt'])],
  ['dsk-private', 'on another curve', async () => (await ecKey('P-384')).privateKey],
  ['dsk-private', 'extractable', async () => (await ecKey('P-256', true)).privateKey],
  ['dsk-private', 'missing', async () => undefined],
  ['dsk-public', 'null', async () => null],
  ['dsk-public', 'not EC', async (jwk: PublicKeyJwk) => ({ ...jwk, kty: 'RSA' })],
  ['dsk-public', 'on another curve', async (jwk: PublicKeyJwk) => ({ ...jwk, crv: 'P-384' })],
  ['dsk-public', 'bad in x', async (jwk: PublicKeyJwk) => ({ ...jwk, x: 'short' })],
  ['dsk-public', 'bad in y', async (jwk: PublicKeyJwk) => ({ ...jwk, y: 7 })],
  ['hwk', 'too short', () => aesKey(128, ['encrypt', 'decrypt'])],
  ['hwk', 'another cipher', () => aesKey(256, ['encrypt', 'decrypt'], 'AES-CBC')],
  ['hwk', 'encrypt only', () => aesKey(256, ['encrypt'])],
])('refuses a %s record that is %s, and can still wipe', async (record, _, make) => {
  const store = createMemoryStore();
  const planted = new Map<string, unknown>();
  const get: KeyValueStore['get'] = async <T>(name: string) =>
    (planted.has(name.split(':', 1).join()) ? planted.get(record) : await store.get(name)) as T;
  const { keys, jwk } = await setup({ ...store, get });
  const blob = await keys.wrap(data);
  planted.set(record, await make(jwk));
  const ops = {
    hwk: [() => keys.wrap(data), () => keys.unwrap(blob)],
    'dsk-private': [() => keys.sign(data)],
    'dsk-public': [() => keys.sign(data), () => keys.publicKey()],
  }[record];
  assert(ops);
  for (const op of ops) await expect(op()).rejects.toBeInstanceOf(KeyStoreError);
  if (record !== 'hwk') {
    await expect(keys.generateSigningKey()).rejects.toBeInstanceOf(KeyStoreError);
  }
  await (await WebKeyStore.open({ store: { ...store, get } })).wipe();
  expect(await store.get('hwk')).toBeUndefined();
});
