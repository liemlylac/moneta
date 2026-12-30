import { concatBytes } from '@noble/hashes/utils.js';
import { verifyEs256, type DeviceKeyStore } from './device-keystore.js';
import {
  acceptLinkQr,
  completeLinkOffer,
  type LinkChannel,
  type LinkOffer,
  type LinkQr,
} from './device-link.js';
import { lp, text } from './encoding.js';
import { ENC_LENGTH, openBase, sealBase } from './hpke.js';
import {
  deviceCertCodec,
  uekBindingCodec,
  verifyObject,
  type UekBinding,
  type UserRef,
} from './identity.js';
import { decodeFields } from './recovery.js';
import type { AuthorContext, RecordAuthor } from './records.js';

export interface InboxDevice extends UserRef {
  deviceId: string;
}

export type InboxStep =
  { type: 'sas'; step: 'commitment' | 'epk_b' | 'epk_a' } | { type: 'verify'; step: 'secret' };

export type InboxMessage = InboxStep & { transactionId: string; body: Uint8Array };

export interface InboxRecipient extends RecordAuthor {
  binding: UekBinding;
  bindingSig: Uint8Array;
}

export type InboxErrorCode =
  | 'malformed'
  | 'bad_version'
  | 'bad_binding'
  | 'bad_device_cert'
  | 'revoked_device'
  | 'untrusted_author'
  | 'bad_signature'
  | 'bad_ciphertext'
  | 'bad_uek';

export class InboxError extends Error {
  override readonly name = 'InboxError';
  constructor(readonly code: InboxErrorCode) {
    super(`inbox rejected: ${code}`);
  }
}

const FORMAT = 1;
const EMPTY = new Uint8Array();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DEVICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[78][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const sameUser = (a: UserRef, b: UserRef) => a.userId === b.userId && a.serverName === b.serverName;
const trusted = (author: RecordAuthor) => author.trust === 'pinned' || author.trust === 'verified';

function deviceBytes(device: InboxDevice): Uint8Array {
  if (
    !DEVICE_ID.test(device.deviceId) ||
    !uekBindingCodec.valid({ ...device, uekPub: new Uint8Array(32) })
  )
    throw new InboxError('malformed');
  return lp(text(device.userId), text(device.serverName), text(device.deviceId));
}

function messageFields(message: {
  type: string;
  step: string;
  transactionId: string;
  body: Uint8Array;
}): Uint8Array[] {
  const { type, step, transactionId, body } = message;
  const valid =
    type === 'sas'
      ? ['commitment', 'epk_b', 'epk_a'].includes(step) && body.length === 32
      : type === 'verify' && step === 'secret' && body.length === 16;
  if (!UUID.test(transactionId) || !valid) throw new InboxError('malformed');
  return [text(transactionId), text(step), body.slice()];
}

function checkAuthor(sender: InboxDevice, ctx: AuthorContext): void {
  const { author, cert, certSig, revocation } = ctx;
  if (!trusted(author)) throw new InboxError('untrusted_author');
  if (
    !sameUser(sender, author) ||
    !sameUser(sender, cert) ||
    sender.deviceId !== cert.deviceId ||
    !verifyObject(deviceCertCodec, cert, certSig, author.umkPub).ok
  )
    throw new InboxError('bad_device_cert');
  if (revocation && (!sameUser(revocation.user, sender) || revocation.devices.has(sender.deviceId)))
    throw new InboxError('revoked_device');
}

function info(type: InboxStep['type'], recipient: Uint8Array): Uint8Array {
  return lp(text('moneta:inbox-seal:v2'), text(type), recipient);
}

function signingInput(
  type: InboxStep['type'],
  sender: Uint8Array,
  recipient: Uint8Array,
  fields: Uint8Array[],
): Uint8Array {
  return lp(text('moneta:inbox-sign:v2'), text(type), sender, recipient, ...fields);
}

export async function sealInboxMessage(
  message: InboxMessage,
  sender: AuthorContext,
  recipient: InboxDevice,
  keys: InboxRecipient,
  store: DeviceKeyStore,
): Promise<Uint8Array> {
  const from = deviceBytes(sender.cert);
  const to = deviceBytes(recipient);
  const fields = messageFields(message);
  checkAuthor(sender.cert, sender);
  if (
    !trusted(keys) ||
    !sameUser(keys, recipient) ||
    !sameUser(keys.binding, recipient) ||
    !verifyObject(uekBindingCodec, keys.binding, keys.bindingSig, keys.umkPub).ok
  )
    throw new InboxError('bad_uek');
  const type = message.type;
  const uekPub = keys.binding.uekPub.slice();
  const dskPub = sender.cert.dskPub.slice();
  const input = signingInput(type, from, to, fields);
  let signature: Uint8Array;
  try {
    signature = await store.sign(input);
  } catch {
    throw new InboxError('bad_signature');
  }
  if (!verifyEs256(dskPub, input, signature)) throw new InboxError('bad_signature');
  try {
    const { enc, ciphertext } = sealBase(
      uekPub,
      info(type, to),
      EMPTY,
      lp(from, ...fields, signature),
    );
    return concatBytes(Uint8Array.of(FORMAT), enc, ciphertext);
  } catch {
    throw new InboxError('bad_uek');
  }
}

export type InboxExpectation = InboxStep & {
  fromDeviceId: string;
  sender?: UserRef;
  transactionId?: string;
};

function checkVersion(bytes: Uint8Array): void {
  if (bytes[0] !== FORMAT) throw new InboxError('bad_version');
}

export async function openInboxMessage(
  bytes: Uint8Array,
  expected: InboxExpectation,
  recipient: InboxDevice,
  uekSecret: Uint8Array,
  resolveAuthor: (sender: InboxDevice) => Promise<AuthorContext | undefined>,
): Promise<InboxMessage & { sender: InboxDevice }> {
  checkVersion(bytes);
  const to = deviceBytes(recipient);
  let plain: Uint8Array;
  try {
    plain = openBase(
      uekSecret,
      info(expected.type, to),
      EMPTY,
      bytes.subarray(1, 1 + ENC_LENGTH),
      bytes.subarray(1 + ENC_LENGTH),
    );
  } catch {
    throw new InboxError('bad_ciphertext');
  }
  let sender: InboxDevice;
  let message: InboxMessage;
  let signature: Uint8Array;
  try {
    const [from, tx, step, body, sig] = decodeFields(plain, 5) as [
      Uint8Array,
      Uint8Array,
      Uint8Array,
      Uint8Array,
      Uint8Array,
    ];
    const [userId, serverName, deviceId] = decodeFields(from, 3).map((field) =>
      decoder.decode(field),
    ) as [string, string, string];
    sender = { userId, serverName, deviceId };
    const { type, step: expectedStep } = expected;
    message = { type, step: expectedStep, transactionId: decoder.decode(tx), body } as InboxMessage;
    if (decoder.decode(step) !== expected.step) throw new InboxError('bad_binding');
    signature = sig;
  } catch (error) {
    if (error instanceof InboxError) throw error;
    throw new InboxError('malformed');
  }
  const from = deviceBytes(sender);
  const fields = messageFields(message);
  if (
    sender.deviceId !== expected.fromDeviceId ||
    (expected.sender && !sameUser(sender, expected.sender)) ||
    (expected.transactionId === undefined
      ? expected.step !== 'commitment'
      : message.transactionId !== expected.transactionId)
  )
    throw new InboxError('bad_binding');
  const author = await resolveAuthor(sender);
  if (!author) throw new InboxError('bad_device_cert');
  checkAuthor(sender, author);
  if (!verifyEs256(author.cert.dskPub, signingInput(message.type, from, to, fields), signature))
    throw new InboxError('bad_signature');
  return { ...message, sender };
}

export function sealFirstLink(
  qr: LinkQr,
  self: UserRef,
  body: Uint8Array,
): { bytes: Uint8Array; channel: LinkChannel } {
  try {
    const { ephPubOld, channel } = acceptLinkQr(qr, self);
    return { channel, bytes: concatBytes(Uint8Array.of(FORMAT), ephPubOld, channel.seal(body)) };
  } catch {
    throw new InboxError('bad_binding');
  }
}

export function openFirstLink(
  bytes: Uint8Array,
  offer: LinkOffer,
): { body: Uint8Array; channel: LinkChannel } {
  checkVersion(bytes);
  try {
    const channel = completeLinkOffer(offer, bytes.subarray(1, 33));
    return { channel, body: channel.open(bytes.subarray(33)) };
  } catch {
    throw new InboxError('bad_ciphertext');
  }
}

export function sealLinkMessage(channel: LinkChannel, body: Uint8Array): Uint8Array {
  return concatBytes(Uint8Array.of(FORMAT), channel.seal(body));
}

export function openLinkMessage(channel: LinkChannel, bytes: Uint8Array): Uint8Array {
  checkVersion(bytes);
  try {
    return channel.open(bytes.subarray(1));
  } catch {
    throw new InboxError('bad_ciphertext');
  }
}
