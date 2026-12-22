import { x25519 } from '@noble/curves/ed25519.js';
import { concatBytes, randomBytes } from '@noble/hashes/utils.js';
import { AeadError, NONCE_LENGTH, open, seal } from './aead.js';
import { base64url, fromBase64url } from './dpop.js';
import { lp, optional, text, uint } from './encoding.js';
import type { UserRef } from './identity.js';
import { hkdf, label } from './kdf.js';
import { decodeFields } from './recovery.js';

export const QR_FORMAT = 0x02;
export const QR_TYPE_LINK = 0x01;
const LINK_URI = 'moneta://link/';
const QR_SECRET_LENGTH = 16;
const X25519_LENGTH = 32;

export class DeviceLinkError extends Error {
  override readonly name = 'DeviceLinkError';
}

export interface LinkQr {
  serverName: string;
  userId?: string | undefined;
  ephPubNew: Uint8Array;
  secret: Uint8Array;
}

export interface LinkOffer {
  qr: LinkQr;
  ephSecretNew: Uint8Array;
}

export type LinkDirection = 'old-to-new' | 'new-to-old';

const utf8 = new TextDecoder('utf-8', { fatal: true });

export function createLinkOffer(serverName: string, userId?: string): LinkOffer {
  const ephSecretNew = x25519.utils.randomSecretKey();
  const ephPubNew = x25519.getPublicKey(ephSecretNew);
  const secret = randomBytes(QR_SECRET_LENGTH);
  return { qr: { serverName, userId, ephPubNew, secret }, ephSecretNew };
}

export function encodeLinkQr({ serverName, userId, ephPubNew, secret }: LinkQr): string {
  if (ephPubNew.length !== X25519_LENGTH || secret.length !== QR_SECRET_LENGTH)
    throw new DeviceLinkError('malformed link QR');
  const user = optional(userId === undefined ? undefined : text(userId));
  const object = lp(text(serverName), user, ephPubNew, secret);
  return LINK_URI + base64url(concatBytes(Uint8Array.of(QR_FORMAT, QR_TYPE_LINK), object));
}

function decodeOptionalText(field: Uint8Array): string | undefined {
  if (field[0] === 0x01) return utf8.decode(field.subarray(1));
  if (field.length !== 1 || field[0] !== 0x00) throw new DeviceLinkError('bad optional field');
  return undefined;
}

export function decodeLinkQr(uri: string): LinkQr {
  const bytes = uri.startsWith(LINK_URI) ? fromBase64url(uri.slice(LINK_URI.length)) : undefined;
  if (bytes?.[0] !== QR_FORMAT || bytes[1] !== QR_TYPE_LINK)
    throw new DeviceLinkError('not a link QR');
  try {
    const [server, user, ephPubNew, secret] = decodeFields(bytes.subarray(2), 4);
    const sizesOk = ephPubNew?.length === X25519_LENGTH && secret?.length === QR_SECRET_LENGTH;
    if (!server || !user || !ephPubNew || !secret || !sizesOk)
      throw new DeviceLinkError('bad field');
    return { serverName: utf8.decode(server), userId: decodeOptionalText(user), ephPubNew, secret };
  } catch {
    throw new DeviceLinkError('malformed link QR');
  }
}

function deriveLinkKey(secret: Uint8Array, peer: Uint8Array, qr: LinkQr, ephPubOld: Uint8Array) {
  let shared: Uint8Array;
  try {
    shared = x25519.getSharedSecret(secret, peer);
  } catch {
    throw new DeviceLinkError('bad ephemeral key');
  }
  return hkdf(shared, 'moneta:device-link:v2', {
    salt: qr.secret,
    context: [text(qr.serverName), qr.ephPubNew, ephPubOld],
  });
}

const messageAad = (direction: LinkDirection, counter: number) =>
  lp(label('moneta:device-link-msg:v2'), text(direction), uint(counter));

export class LinkChannel {
  #sent = 0;
  #received = 0;

  constructor(
    private readonly key: Uint8Array,
    private readonly outbound: LinkDirection,
  ) {}

  seal(message: Uint8Array): Uint8Array {
    const { nonce, ciphertext } = seal(this.key, message, messageAad(this.outbound, this.#sent++));
    return concatBytes(nonce, ciphertext);
  }

  open(sealed: Uint8Array): Uint8Array {
    const inbound = this.outbound === 'old-to-new' ? 'new-to-old' : 'old-to-new';
    const [nonce, ciphertext] = [sealed.subarray(0, NONCE_LENGTH), sealed.subarray(NONCE_LENGTH)];
    try {
      const plain = open(this.key, nonce, ciphertext, messageAad(inbound, this.#received));
      this.#received++;
      return plain;
    } catch (error) {
      if (error instanceof AeadError) throw new DeviceLinkError('link message rejected');
      throw error;
    }
  }
}

export function acceptLinkQr(
  qr: LinkQr,
  self: UserRef,
): { ephPubOld: Uint8Array; channel: LinkChannel } {
  if (qr.serverName !== self.serverName || (qr.userId !== undefined && qr.userId !== self.userId))
    throw new DeviceLinkError('link QR is for another account');
  const ephSecretOld = x25519.utils.randomSecretKey();
  const ephPubOld = x25519.getPublicKey(ephSecretOld);
  const key = deriveLinkKey(ephSecretOld, qr.ephPubNew, qr, ephPubOld);
  return { ephPubOld, channel: new LinkChannel(key, 'old-to-new') };
}

export function completeLinkOffer(offer: LinkOffer, ephPubOld: Uint8Array): LinkChannel {
  if (ephPubOld.length !== X25519_LENGTH) throw new DeviceLinkError('bad ephemeral key');
  const key = deriveLinkKey(offer.ephSecretNew, ephPubOld, offer.qr, ephPubOld);
  return new LinkChannel(key, 'new-to-old');
}
