import { describe, expect, it } from 'vitest';
import { randomBytes } from '@noble/hashes/utils.js';
import { publicKeyFromJwk } from '../../../src/v2/device-keystore.js';
import {
  acceptLinkQr,
  completeLinkOffer,
  createLinkOffer,
  decodeLinkQr,
  encodeLinkQr,
} from '../../../src/v2/device-link.js';
import { openKey, sealKey, spaceKeyInfo } from '../../../src/v2/hpke.js';
import * as identity from '../../../src/v2/identity.js';
import * as recovery from '../../../src/v2/recovery.js';
import { MemoryKeyStore } from '../../../src/v2/testing/memory-keystore.js';

const USER = { userId: 'u_alice', serverName: 'example.com' };
const SPACE = { spaceId: '0193b5c4-0000-7000-8000-000000000001', epoch: 0, ...USER };

// Another member sealed the epoch key to the user's UEK in a keyring record.
function expectReadsSpace(original: identity.UserKeys, restored: identity.UserKeys) {
  const epochKey = randomBytes(32);
  const { enc, ciphertext } = sealKey(original.uek.publicKey, spaceKeyInfo(SPACE), epochKey);
  expect(openKey(restored.uek.secretKey, spaceKeyInfo(SPACE), enc, ciphertext)).toEqual(epochKey);
}

describe('e2e: a new device gets the user keys', () => {
  it('through a QR device link, then reads spaces and gets a certificate', async () => {
    const keys = identity.generateUserKeys();
    const newStore = new MemoryKeyStore();
    const dskPub = publicKeyFromJwk(await newStore.generateSigningKey());

    // New device shows the QR; the old device scans it.
    const offer = createLinkOffer(USER.serverName);
    const scanned = acceptLinkQr(decodeLinkQr(encodeLinkQr(offer.qr)), USER);
    // The relay carries ephPubOld and opaque link messages only.
    const toNew = scanned.channel.seal(recovery.encodeUserSecrets(keys));
    const channel = completeLinkOffer(offer, scanned.ephPubOld);
    const received = recovery.decodeUserSecrets(channel.open(toNew));
    expect(received).toEqual(keys);
    expectReadsSpace(keys, received);

    // Back channel: the old device signs the new device's dsk_pub into a certificate.
    const cert = {
      ...USER,
      deviceId: '0193b5c4-0000-7000-8000-0000000000aa',
      dskPub: scanned.channel.open(channel.seal(dskPub)),
      securityLevel: newStore.securityLevel(),
      createdAt: Date.UTC(2026, 11, 15),
    };
    const { deviceCertCodec: codec, signObject, verifyObject } = identity;
    const sig = signObject(codec, cert, keys.umk.secretKey);
    expect(verifyObject(codec, cert, sig, received.umk.publicKey)).toEqual({ ok: true });
  });

  it('on a blank device from the 12 words and the server-stored backup blob', () => {
    const keys = identity.generateUserKeys();
    const words = recovery.generateRecoveryKey();
    const entropy = recovery.recoveryEntropy(words);
    const backupBlob = recovery.sealBackup(recovery.deriveBackupKey(entropy), keys, USER);

    // Every device is lost; the user types the words (any case or spacing) on a new one.
    const typed = recovery.recoveryEntropy(words.toUpperCase().split(' ').join('  '));
    const restored = recovery.openBackup(recovery.deriveBackupKey(typed), backupBlob, USER);
    expect(restored).toEqual(keys);
    expectReadsSpace(keys, restored);
  });
});
