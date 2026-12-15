import { describe, expect, it } from 'vitest';
import { bytesToHex, concatBytes, randomBytes } from '@noble/hashes/utils.js';
import { open, seal } from '../../../src/v2/aead.js';
import { publicKeyFromJwk, type DeviceKeyStore } from '../../../src/v2/device-keystore.js';
import { createDpopProof, jwkThumbprint, verifyDpopProof } from '../../../src/v2/dpop.js';
import { lp, text, uint } from '../../../src/v2/encoding.js';
import { openKey, sealKey, spaceKeyInfo } from '../../../src/v2/hpke.js';
import {
  checkPin,
  deviceCertCodec,
  generateUserKeys,
  signObject,
  uekBindingCodec,
  umkFingerprint,
  verifyObject,
  type DeviceCert,
  type Pin,
  type UserKeys,
} from '../../../src/v2/identity.js';
import { pickle, unpickle } from '../../../src/v2/pickle.js';
import { checkSsoNonce, ssoNonceString } from '../../../src/v2/sso-nonce.js';
import { MemoryKeyStore } from '../../../src/v2/testing/memory-keystore.js';

const NOW = new Date('2026-12-15T10:00:00Z');
const SERVER = 'example.com';

interface Device {
  store: DeviceKeyStore;
  cert: DeviceCert;
  certSig: Uint8Array;
}

interface User {
  userId: string;
  keys: UserKeys;
  uekSig: Uint8Array;
  devices: Device[];
}

async function addDevice(user: Omit<User, 'devices'>, deviceId: string): Promise<Device> {
  const store = new MemoryKeyStore();
  const jwk = await store.generateSigningKey();
  const cert: DeviceCert = {
    userId: user.userId,
    serverName: SERVER,
    deviceId,
    dskPub: publicKeyFromJwk(jwk),
    securityLevel: store.securityLevel(),
    createdAt: NOW.getTime(),
  };
  return { store, cert, certSig: signObject(deviceCertCodec, cert, user.keys.umk.secretKey) };
}

async function register(userId: string, deviceIds: string[]): Promise<User> {
  const keys = generateUserKeys();
  const binding = { userId, serverName: SERVER, uekPub: keys.uek.publicKey };
  const base = { userId, keys, uekSig: signObject(uekBindingCodec, binding, keys.umk.secretKey) };
  const devices = await Promise.all(deviceIds.map((id) => addDevice(base, id)));
  return { ...base, devices };
}

// What the key directory serves for a user; a hostile server may change any of it.
function directoryEntry(user: User) {
  return {
    pin: { userId: user.userId, serverName: SERVER, umkPub: user.keys.umk.publicKey } satisfies Pin,
    uekPub: user.keys.uek.publicKey,
    uekSig: user.uekSig,
    devices: user.devices.map(({ cert, certSig }) => ({ cert, certSig })),
  };
}

type Entry = ReturnType<typeof directoryEntry>;

// INVARIANT #13: seal only to a UEK signed by a UMK the client already knows.
function trustedUek(pinned: Pin | undefined, entry: Entry): Uint8Array {
  const pin = checkPin(pinned, entry.pin);
  if (pin === 'changed') throw new Error('key changed: verify before sharing');
  const binding = { userId: entry.pin.userId, serverName: SERVER, uekPub: entry.uekPub };
  if (!verifyObject(uekBindingCodec, binding, entry.uekSig, entry.pin.umkPub).ok)
    throw new Error('bad UEK');
  return entry.uekPub;
}

const SPACE = '01890a5d-ac96-774b-bcce-b302099a8001';

describe('e2e: identity, pinning and sealed space keys', () => {
  it('runs the whole flow between Alice and Bob', async () => {
    const bob = await register('u_bobbb7', [
      '01890a5d-ac96-774b-bcce-b302099a80b1',
      '01890a5d-ac96-774b-bcce-b302099a80b2',
    ]);

    // Alice looks Bob up and checks every device cert against the UMK she pins now.
    const bobEntry = directoryEntry(bob);
    expect(checkPin(undefined, bobEntry.pin)).toBe('first_use');
    for (const { cert, certSig } of bobEntry.devices) {
      expect(verifyObject(deviceCertCodec, cert, certSig, bobEntry.pin.umkPub)).toEqual({
        ok: true,
      });
    }
    // The fingerprint from Bob's QR code matches the key the server served.
    const qrFingerprint = bytesToHex(
      umkFingerprint({ userId: bob.userId, serverName: SERVER }, bob.keys.umk.publicKey),
    );
    expect(bytesToHex(umkFingerprint(bobEntry.pin, bobEntry.pin.umkPub))).toBe(qrFingerprint);
    const alicePinForBob = bobEntry.pin;

    // Alice creates epoch 0 of a wallet and seals the bundle to herself and to Bob.
    const ek = randomBytes(32);
    const bundle = concatBytes(Uint8Array.of(0x00), ek, new Uint8Array(32));
    const info = spaceKeyInfo({ spaceId: SPACE, epoch: 0, userId: bob.userId, serverName: SERVER });
    const sealedForBob = sealKey(trustedUek(alicePinForBob, bobEntry), info, bundle);

    // Bob opens it on either device (UEK is per user) and gets EK.
    const opened = openKey(bob.keys.uek.secretKey, info, sealedForBob.enc, sealedForBob.ciphertext);
    expect(opened.subarray(1, 33)).toEqual(ek);

    // Alice writes with EK; Bob reads it. AAD binds the space and epoch.
    const aad = lp(text(SPACE), uint(0));
    const msg = seal(ek, text('coffee 45000'), aad);
    expect(
      new TextDecoder().decode(open(opened.subarray(1, 33), msg.nonce, msg.ciphertext, aad)),
    ).toBe('coffee 45000');
    expect(() =>
      open(opened.subarray(1, 33), msg.nonce, msg.ciphertext, lp(text(SPACE), uint(1))),
    ).toThrow();

    // Bob's web device pickles its keys; only that device can unpickle them.
    const [web, phone] = bob.devices as [Device, Device];
    const owner = { userId: bob.userId, serverName: SERVER, deviceId: web.cert.deviceId };
    const pickleKey = randomBytes(32);
    const keyring = {
      umkSecret: bob.keys.umk.secretKey,
      uekSecret: bob.keys.uek.secretKey,
      spaceKeys: [{ spaceId: SPACE, epoch: 0, bundle: opened }],
    };
    const blob = pickle(pickleKey, keyring, owner);
    expect(unpickle(pickleKey, blob, owner)).toEqual(keyring);
    expect(() => unpickle(pickleKey, blob, { ...owner, deviceId: phone.cert.deviceId })).toThrow();

    // Bob's web device calls the server: the DPoP key is the one in its signed cert.
    const certJkt = jwkThumbprint(await web.store.publicKey());
    const htu = `https://api.${SERVER}/_moneta/client/v1/sync/${SPACE}/batch`;
    const proof = await createDpopProof(web.store, { htm: 'POST', htu, accessToken: 'at' }, NOW);
    const checked = verifyDpopProof(proof, {
      htm: 'POST',
      htu,
      accessToken: 'at',
      jkt: certJkt,
      now: NOW,
    });
    expect(checked.ok).toBe(true);
    const phoneProof = await createDpopProof(
      phone.store,
      { htm: 'POST', htu, accessToken: 'at' },
      NOW,
    );
    expect(
      verifyDpopProof(phoneProof, { htm: 'POST', htu, accessToken: 'at', jkt: certJkt, now: NOW }),
    ).toEqual({ ok: false, reason: 'key_mismatch' });

    // An SSO ID token for this server and this device key is useless elsewhere.
    const random = randomBytes(32);
    const nonce = ssoNonceString(SERVER, certJkt, random);
    expect(checkSsoNonce(nonce, SERVER, certJkt, random)).toBe(true);
    expect(checkSsoNonce(nonce, 'evil.example', certJkt, random)).toBe(false);
  });

  it('refuses to seal when the server swaps Bob’s keys after Alice pinned them', async () => {
    const bob = await register('u_bobbb7', ['01890a5d-ac96-774b-bcce-b302099a80b1']);
    const mallory = await register('u_bobbb7', ['01890a5d-ac96-774b-bcce-b302099a80c1']);
    const pinned = directoryEntry(bob).pin;
    const swapped = directoryEntry(mallory);
    expect(checkPin(pinned, swapped.pin)).toBe('changed');
    expect(() => trustedUek(pinned, swapped)).toThrow('key changed');

    // Keeping Bob's UMK but serving Mallory's UEK fails the UEK binding.
    const mixed = { ...directoryEntry(bob), uekPub: mallory.keys.uek.publicKey };
    expect(() => trustedUek(pinned, mixed)).toThrow('bad UEK');

    // A device cert signed by another UMK does not chain to Bob.
    const forged = swapped.devices[0];
    expect(
      forged && verifyObject(deviceCertCodec, forged.cert, forged.certSig, pinned.umkPub).ok,
    ).toBe(false);
  });
});
