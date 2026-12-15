import { describe, expect, it } from 'vitest';
import { randomBytes } from '@noble/hashes/utils.js';
import { base64url, fromBase64url } from '../../src/v2/dpop.js';
import {
  acceptLinkQr,
  completeLinkOffer,
  createLinkOffer,
  decodeLinkQr,
  DeviceLinkError,
  encodeLinkQr,
} from '../../src/v2/device-link.js';

const SELF = { userId: 'u_abc', serverName: 'example.com' };

function link() {
  const offer = createLinkOffer(SELF.serverName, SELF.userId);
  const { ephPubOld, channel: old } = acceptLinkQr(decodeLinkQr(encodeLinkQr(offer.qr)), SELF);
  return { old, fresh: completeLinkOffer(offer, ephPubOld) };
}

describe('link QR', () => {
  it('round-trips with and without user_id as 0x02 || 0x01 || enc(object)', () => {
    for (const userId of [SELF.userId, undefined]) {
      const { qr } = createLinkOffer(SELF.serverName, userId);
      const uri = encodeLinkQr(qr);
      expect(fromBase64url(uri.slice('moneta://link/'.length))?.subarray(0, 2)).toEqual(
        Uint8Array.of(0x02, 0x01),
      );
      expect(decodeLinkQr(uri)).toEqual(qr);
      expect(qr.secret).toHaveLength(16);
    }
  });

  it('rejects other URIs, types, formats, bad optionals, truncation and trailing bytes', () => {
    const uri = encodeLinkQr(createLinkOffer(SELF.serverName).qr);
    const bytes = fromBase64url(uri.slice('moneta://link/'.length)) ?? new Uint8Array();
    const variant = (edit: (b: Uint8Array) => Uint8Array) =>
      `moneta://link/${base64url(edit(bytes.slice()))}`;
    for (const bad of [
      uri.replace('link', 'verify'),
      'moneta://link/!!',
      variant((b) => ((b[0] = 0x01), b)),
      variant((b) => ((b[1] = 0x02), b)),
      variant((b) => ((b[2 + 4 + 'example.com'.length + 4] = 0x02), b)),
      variant((b) => Uint8Array.of(...b, 0)),
      variant((b) => b.subarray(0, b.length - 1)),
    ])
      expect(() => decodeLinkQr(bad)).toThrow(DeviceLinkError);
    const { qr } = createLinkOffer(SELF.serverName);
    expect(() => encodeLinkQr({ ...qr, secret: new Uint8Array(15) })).toThrow(DeviceLinkError);
  });
});

describe('link channel', () => {
  it('carries messages both ways', () => {
    const { old, fresh } = link();
    expect(fresh.open(old.seal(Uint8Array.of(1, 2)))).toEqual(Uint8Array.of(1, 2));
    expect(old.open(fresh.seal(Uint8Array.of(3)))).toEqual(Uint8Array.of(3));
  });

  it('cannot be opened without the QR secret (MITM on the relay)', () => {
    const offer = createLinkOffer(SELF.serverName, SELF.userId);
    // The relay sees eph_pub_new and plays the old device, but never saw the QR secret.
    const mitm = acceptLinkQr({ ...offer.qr, secret: randomBytes(16) }, SELF);
    const fresh = completeLinkOffer(offer, mitm.ephPubOld);
    expect(() => fresh.open(mitm.channel.seal(Uint8Array.of(1)))).toThrow(DeviceLinkError);
    expect(() => mitm.channel.open(fresh.seal(Uint8Array.of(1)))).toThrow(DeviceLinkError);
  });

  it('rejects replayed, reordered, reflected (direction), tampered and short messages', () => {
    const { old, fresh } = link();
    const first = old.seal(Uint8Array.of(1));
    const second = old.seal(Uint8Array.of(2));
    expect(() => fresh.open(second)).toThrow(DeviceLinkError);
    expect(fresh.open(first)).toEqual(Uint8Array.of(1));
    expect(() => fresh.open(first)).toThrow(DeviceLinkError);
    const tampered = second.slice();
    tampered[30] = (tampered[30] ?? 0) ^ 1;
    expect(() => fresh.open(tampered)).toThrow(DeviceLinkError);
    expect(fresh.open(second)).toEqual(Uint8Array.of(2));
    expect(() => old.open(old.seal(Uint8Array.of(3)))).toThrow(DeviceLinkError);
    expect(() => fresh.open(new Uint8Array(10))).toThrow(DeviceLinkError);
  });

  it('refuses a QR for another account and bad ephemeral keys', () => {
    const { qr } = createLinkOffer(SELF.serverName, SELF.userId);
    expect(() => acceptLinkQr(qr, { ...SELF, userId: 'u_xyz' })).toThrow(DeviceLinkError);
    expect(() => acceptLinkQr(qr, { ...SELF, serverName: 'other.com' })).toThrow(DeviceLinkError);
    const offer = createLinkOffer(SELF.serverName);
    expect(() => completeLinkOffer(offer, new Uint8Array(31))).toThrow(DeviceLinkError);
    expect(() => completeLinkOffer(offer, new Uint8Array(32))).toThrow('bad ephemeral key');
  });
});
