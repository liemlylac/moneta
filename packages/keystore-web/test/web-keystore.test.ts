import {
  deviceCertCodec,
  encryptRecord,
  generateSpaceKey,
  generateUserKeys,
  KeyStoreError,
  publicKeyFromJwk,
  signObject,
  verifyEs256,
  verifyRecord,
  type DeviceCert,
  type PublicKeyJwk,
  type RecordHeader,
} from '@moneta/crypto';
import { openIdbStore, WebKeyStore, type KeyValueStore } from '@moneta/keystore-web';
import { createMemoryStore } from '@moneta/keystore-web/testing';
import type { StoredValue } from '../src/idb-store';
import { IDBFactory } from 'fake-indexeddb';
import { assert, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => {
  vi.restoreAllMocks();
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
    const view = Uint8Array.of(9, 4, 5, 9).subarray(1, 3);
    expect(verifies(jwk, await keys.sign(view), Uint8Array.of(4, 5))).toBe(true);
    expect(await keys.unwrap(await keys.wrap(view))).toEqual(Uint8Array.of(4, 5));
    expect(await keys.unwrap(await keys.wrap(new Uint8Array()))).toEqual(new Uint8Array());
    expect(keys.securityLevel()).toBe('software');
    await store.put('dsk-public', { ...jwk, ext: true });
    expect(await keys.publicKey()).toEqual(jwk);
  });

  it('keeps one key when two instances generate at once', async () => {
    const store = await newStore();
    const first = await WebKeyStore.open({ store });
    const second = await WebKeyStore.open({ store });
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
  });

  it('keeps the winning wrap key when another open() writes late', async () => {
    const store = await newStore();
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let reached = () => {};
    const writing = new Promise<void>((resolve) => (reached = resolve));
    const late: KeyValueStore = {
      ...store,
      putAllIfAbsent: async (absent, records, guard) => {
        reached();
        await gate;
        return store.putAllIfAbsent(absent, records, guard);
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
  const random = vi.spyOn(crypto, 'getRandomValues');
  const plain = new Uint8Array(200_000).fill(7);
  const blob = await keys.wrap(plain);
  const again = await keys.wrap(plain);
  expect(blob).toHaveLength(1 + 12 + plain.length + 16);
  expect(blob[0]).toBe(0x02);
  expect(again.subarray(1, 13)).not.toEqual(blob.subarray(1, 13));
  expect(random.mock.results.map((r) => r.value as unknown)).toEqual([
    blob.slice(1, 13),
    again.slice(1, 13),
  ]);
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
    ...[0x00, 0x01, 0x03, 0xff].map((version) => blob.map((b, i) => (i === 0 ? version : b))),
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
  expect(await store.get('dsk-public')).toEqual(jwk);
  for (const name of ['dsk-private', 'hwk']) {
    const key = await store.get<CryptoKey>(name);
    expect.assert(key);
    for (const format of ['pkcs8', 'raw', 'jwk'] as const) {
      await expect(crypto.subtle.exportKey(format, key)).rejects.toThrow();
    }
  }
  expect(Reflect.ownKeys(keys)).toEqual([]);
});

async function identity(store: KeyValueStore) {
  const { keys, jwk } = await setup(store);
  const blob = await keys.wrap(data);
  await store.put('pickle', blob);
  return { keys, jwk, blob };
}

async function logoutAndLogin(store: KeyValueStore) {
  await (await WebKeyStore.open({ store })).wipe();
  return identity(store);
}

async function expectIntact(store: KeyValueStore, next: Awaited<ReturnType<typeof identity>>) {
  expect(await next.keys.publicKey()).toEqual(next.jwk);
  expect(await next.keys.unwrap(next.blob)).toEqual(data);
  expect(await store.get('pickle')).toEqual(next.blob);
}

it.each([false, true])(
  'never wipes a later login again, also when the first clear failed: %s',
  async (failed) => {
    const [a, b] = [await openIdb(), await openIdb()];
    const failure = new Error('clear failed');
    const clearIf = vi.fn((guard: Parameters<KeyValueStore['clearIf']>[0]) => a.clearIf(guard));
    if (failed) clearIf.mockRejectedValueOnce(failure);
    const { keys } = await identity({ ...a, clearIf });
    if (failed) await expect(keys.wipe()).rejects.toBe(failure);
    else await keys.wipe();
    await expect(keys.publicKey()).rejects.toBeInstanceOf(KeyStoreError);
    const next = await logoutAndLogin(b);
    await keys.wipe();
    expect(clearIf).toHaveBeenCalledTimes(2);
    await expectIntact(b, next);
  },
);

it('never signs a record with the identity that replaced its own', async () => {
  const [a, b] = [await openIdb(), await openIdb()];
  const { keys, jwk, blob } = await identity(a);
  const user = { userId: 'u_abc234', serverName: 'example.com' };
  const umk = generateUserKeys().umk;
  const cert: DeviceCert = {
    ...user,
    deviceId: '01890a5d-ac96-774b-bcce-b302099a8057',
    dskPub: publicKeyFromJwk(jwk),
    securityLevel: keys.securityLevel(),
    createdAt: 1_765_800_000_000,
  };
  const header: RecordHeader = {
    spaceId: '01890a5d-ac96-774b-bcce-b302099a0001',
    recordId: '01890a5d-ac96-774b-bcce-b302099a0002',
    epoch: 1,
    schemaVersion: 1,
    authorDeviceId: cert.deviceId,
    version: 1,
    devSeq: 1,
    prevHash: new Uint8Array(32),
  };
  const inner = {
    payload: {},
    deleted: false,
    seen: {},
    keyringHead: { recordId: header.recordId, version: 1, hash: 'A'.repeat(43) },
  };
  const ek = generateSpaceKey();
  const reading = verifyRecord(await encryptRecord(header, inner, ek, keys), {
    cert,
    certSig: signObject(deviceCertCodec, cert, umk.secretKey),
    author: { ...user, umkPub: umk.publicKey, trust: 'pinned' },
    canWrite: () => true,
    keys: [ek],
  });
  expect(reading).toBeDefined();

  const next = await logoutAndLogin(b);
  await expect(encryptRecord(header, inner, ek, keys)).rejects.toBeInstanceOf(KeyStoreError);
  await rejectsAll(keys, blob);
  await rejectsAll(keys, next.blob);
  await expect(keys.generateSigningKey()).rejects.toBeInstanceOf(KeyStoreError);
  await expectIntact(b, next);
});

it.each([
  ['dsk-public', (keys: WebKeyStore) => keys.sign(data)],
  ['dsk-private', (keys: WebKeyStore) => keys.sign(data)],
  ['hwk', (keys: WebKeyStore) => keys.wrap(data)],
])('rejects when the identity is replaced just before %s is read', async (record, use) => {
  const [a, b] = [await openIdb(), await openIdb()];
  let armed = false;
  const get: KeyValueStore['get'] = async <T extends StoredValue>(name: string) => {
    if (armed && name === record) {
      armed = false;
      await logoutAndLogin(b);
    }
    return a.get<T>(name);
  };
  const { keys } = await identity({ ...a, get });
  armed = true;
  await expect(use(keys)).rejects.toBeInstanceOf(KeyStoreError);
});

it.each(['while the key is generated', 'just before the commit'])(
  'commits nothing when another tab logs out %s',
  async (moment) => {
    const [a, b] = [await openIdb(), await openIdb()];
    const logout = async () => {
      await (await WebKeyStore.open({ store: b })).wipe();
      await WebKeyStore.open({ store: b });
    };
    let armed = false;
    const keys = await WebKeyStore.open({
      store: {
        ...a,
        putAllIfAbsent: async (...args) => {
          if (armed && moment === 'just before the commit') await logout();
          return a.putAllIfAbsent(...args);
        },
      },
    });
    armed = true;
    if (moment === 'while the key is generated') {
      const generate = crypto.subtle.generateKey.bind(crypto.subtle);
      vi.spyOn(crypto.subtle, 'generateKey').mockImplementationOnce(async (...args) => {
        const pair = await generate(...args);
        await logout();
        return pair;
      });
    }
    await expect(keys.generateSigningKey()).rejects.toBeInstanceOf(KeyStoreError);
    expect(await b.get('dsk-public')).toBeUndefined();
    expect(await b.get('dsk-private')).toBeUndefined();
  },
);

// Runs `then` once, right after the first write made through the returned store.
function afterFirstWrite(store: KeyValueStore, then: () => Promise<void>): KeyValueStore {
  let done = false;
  const hook = async <T>(write: Promise<T>) => {
    const result = await write;
    if (!done) {
      done = true;
      await then();
    }
    return result;
  };
  return {
    ...store,
    put: (...args) => hook(store.put(...args)),
    putIfAbsent: (...args) => hook(store.putIfAbsent(...args)),
    putAllIfAbsent: (...args) => hook(store.putAllIfAbsent(...args)),
  };
}

it('leaves no half identity when another tab logs out after the first write', async () => {
  const [a, b] = [await openIdb(), await openIdb()];
  await WebKeyStore.open({ store: a });
  const logout = async () => (await WebKeyStore.open({ store: b })).wipe();
  const keys = await WebKeyStore.open({ store: afterFirstWrite(a, logout) });
  await keys.generateSigningKey();
  for (const name of ['generation', 'hwk', 'dsk-public', 'dsk-private']) {
    expect(await b.get(name)).toBeUndefined();
  }
});

it('shows other tabs a generation only together with its wrap key', async () => {
  const [a, b] = [await openIdb(), await openIdb()];
  const join = async () => {
    const other = await WebKeyStore.open({ store: b });
    expect(await other.unwrap(await other.wrap(data))).toEqual(data);
  };
  await WebKeyStore.open({ store: afterFirstWrite(a, join) });
});

it('refuses to open on a generation that is gone or damaged', async () => {
  const store = createMemoryStore();
  const wiped = afterFirstWrite(store, () => store.clear());
  await expect(WebKeyStore.open({ store: wiped })).rejects.toBeInstanceOf(KeyStoreError);
  await store.put('generation', 7);
  await expect(WebKeyStore.open({ store })).rejects.toBeInstanceOf(KeyStoreError);
});

const p256 = async () => (await ecKey('P-256')).privateKey;
const otherY = async () => (await (await setup()).keys.publicKey()).y;

// An unusable public key is off the curve; a foreign private key does not match the public one.
it.each(['dsk-public', 'dsk-private'])('rejects a %s replaced by another tab', async (record) => {
  const [a, b] = [await openIdb(), await openIdb()];
  const { keys, jwk } = await identity(a);
  await b.put(record, record === 'dsk-public' ? { ...jwk, y: await otherY() } : await p256());
  await expect(keys.sign(data)).rejects.toBeInstanceOf(KeyStoreError);
  await expect(keys.publicKey()).rejects.toBeInstanceOf(KeyStoreError);
});

// Sets one of the two bits that base64url decoding drops, so the bytes stay the same.
const nonCanonical = (coordinate: string) => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  return coordinate.slice(0, -1) + alphabet.charAt(alphabet.indexOf(coordinate.slice(-1)) + 1);
};

it('propagates store failures from open(), generate and sign', async () => {
  const failure = new Error('store failed');
  for (const method of ['get', 'putAllIfAbsent'] as const) {
    const store = createMemoryStore();
    const keys = await WebKeyStore.open({ store });
    vi.spyOn(store, method).mockRejectedValue(failure);
    await expect(keys.generateSigningKey().then(() => keys.sign(data))).rejects.toBe(failure);
    await store.clear();
    await expect(WebKeyStore.open({ store })).rejects.toBe(failure);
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
  [
    'dsk-public',
    'not canonical',
    async (jwk: PublicKeyJwk) => ({ ...jwk, x: nonCanonical(jwk.x) }),
  ],
  ['hwk', 'too short', () => aesKey(128, ['encrypt', 'decrypt'])],
  ['hwk', 'another cipher', () => aesKey(256, ['encrypt', 'decrypt'], 'AES-CBC')],
  ['hwk', 'encrypt only', () => aesKey(256, ['encrypt'])],
  [
    'hwk',
    'extractable',
    () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']),
  ],
])('refuses a %s record that is %s, and can still wipe', async (record, _, make) => {
  const store = createMemoryStore();
  const planted = new Map<string, unknown>();
  const get: KeyValueStore['get'] = async <T>(name: string) =>
    (planted.has(name) ? planted.get(name) : await store.get(name)) as T;
  const { keys, jwk } = await setup({ ...store, get });
  const blob = await keys.wrap(data);
  planted.set(record, await make(jwk));
  const ops = {
    hwk: [() => keys.wrap(data), () => keys.unwrap(blob)],
    'dsk-private': [() => keys.sign(data), () => keys.publicKey()],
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
