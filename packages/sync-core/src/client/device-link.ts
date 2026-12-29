import * as C from '@moneta/crypto';
import * as P from '@moneta/protocol';
import { DeviceCert, SignedDeviceCert, fromBase64url, toBase64url, uuidv7 } from '@moneta/schema';
import { z } from 'zod';
import { createRecoveryClient, type RecoveryOptions } from './recovery.js';

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('invalid link contract');
  return value;
}
const send = required(P.KEYS_ENDPOINTS.find((e) => e.id === 'keys.inboxSend'));
const list = required(P.KEYS_ENDPOINTS.find((e) => e.id === 'keys.inboxList'));
const ack = required(P.KEYS_ENDPOINTS.find((e) => e.id === 'keys.inboxAck'));
const devices = required(P.DEVICES_ENDPOINTS.find((e) => e.id === 'devices.list'));
type Api = Awaited<ReturnType<typeof createRecoveryClient>>['api'];
const bytes = z.instanceof(Uint8Array);

async function deliver(api: Api, to: P.InboxAddress, value: Uint8Array) {
  await api.call(send, { body: { to, type: 'link', ciphertext: toBase64url(value) } });
}

async function receive<T>(
  api: Api,
  mailbox: { ephPubNew?: string },
  open: (value: Uint8Array) => T,
) {
  const seen = new Set<string>();
  let result: T | undefined;
  let accepted: string | undefined;
  let replay = false;
  for (;;) {
    const ids = new Set<string>();
    const { messages } = await api.call(list, { body: mailbox });
    if (!messages.length) throw new Error('link message missing');
    for (const raw of messages) {
      const parsed = P.parseInboxItem(raw);
      const id = parsed.ok ? parsed.item.messageId : parsed.messageId;
      if (id) ids.add(id);
      if (id && seen.has(id)) replay = true;
      if (!parsed.ok || parsed.item.type !== 'link') continue;
      const { ciphertext } = parsed.item;
      if (accepted === ciphertext) replay = true;
      if (accepted) continue;
      try {
        result = open(required(fromBase64url(ciphertext)));
        accepted = ciphertext;
      } catch {
        // A bad envelope must not obscure a later authenticated message.
      }
    }
    if (ids.size) await api.call(ack, { body: { ...mailbox, messageIds: [...ids] } });
    if (replay) throw new Error('link replay');
    if (result !== undefined) return result;
    if (messages.length < P.MAX_INBOX_PAGE || !ids.size) throw new Error('invalid link message');
    for (const id of ids) seen.add(id);
  }
}

export async function linkDevices(
  old: RecoveryOptions & { certificate: SignedDeviceCert; wrapped: Uint8Array },
  fresh: RecoveryOptions,
  confirm: (qr: string) => Promise<boolean>,
) {
  const prior = P.Session.parse(old.session);
  const next = P.Session.parse(fresh.session);
  const cert = SignedDeviceCert.parse(old.certificate);
  const { serverName, userId, deviceId } = cert.object;
  if (
    prior.provisional ||
    !next.provisional ||
    prior.userId !== userId ||
    next.userId !== userId ||
    old.serverName !== serverName ||
    fresh.serverName !== serverName ||
    fresh.keys.securityLevel() !== 'software'
  )
    throw new Error('link identity mismatch');
  const oldPub = C.publicKeyFromJwk(await old.keys.publicKey());
  const dsk = C.publicKeyFromJwk(await fresh.keys.publicKey());
  if (cert.object.dskPub !== toBase64url(oldPub) || toBase64url(dsk) === cert.object.dskPub)
    throw new Error('link device mismatch');
  const offer = C.createLinkOffer(serverName, userId);
  const qr = C.encodeLinkQr(offer.qr);
  if (!z.boolean().parse(await confirm(qr))) throw new Error('link canceled');
  const { api: a } = await createRecoveryClient(old);
  const { api: b, resume } = await createRecoveryClient(fresh);
  const checkCap = async () => {
    const { devices: entries } = await a.call(devices);
    if (entries.filter((d) => d.status === 'active').length >= 5)
      throw new Error('device limit reached');
  };
  await checkCap();
  const secrets = bytes.parse(await old.keys.unwrap(bytes.parse(old.wrapped)));
  const mailbox = { ephPubNew: toBase64url(offer.qr.ephPubNew) };
  try {
    const keys = C.decodeUserSecrets(secrets);
    if (
      !C.verifyObject(
        C.deviceCertCodec,
        { ...cert.object, dskPub: oldPub },
        required(fromBase64url(cert.signature)),
        keys.umk.publicKey,
      ).ok
    )
      throw new Error('invalid linking certificate');
    const first = C.sealFirstLink(C.decodeLinkQr(qr), { serverName, userId }, secrets);
    await deliver(a, mailbox, first.bytes);
    const peer = await receive(b, mailbox, (v) => C.openFirstLink(v, offer));
    try {
      const body = bytes.parse(peer.body);
      C.decodeUserSecrets(body);
      await deliver(b, { userId, deviceId }, C.sealLinkMessage(peer.channel, dsk));
      const reply = await receive(a, {}, (v) => C.openLinkMessage(first.channel, v));
      const dskPub = DeviceCert.shape.dskPub.parse(toBase64url(bytes.parse(reply)));
      if (dskPub !== toBase64url(dsk)) throw new Error('link key mismatch');
      await checkCap();
      const object = DeviceCert.parse({
        serverName,
        userId,
        deviceId: uuidv7(),
        securityLevel: 'software',
        createdAt: (old.now ?? Date.now)(),
        dskPub,
      });
      const signature = toBase64url(
        C.signObject(C.deviceCertCodec, { ...object, dskPub: reply }, keys.umk.secretKey),
      );
      const encoded = new TextEncoder().encode(JSON.stringify({ object, signature }));
      await deliver(a, mailbox, C.sealLinkMessage(first.channel, encoded));
      const returned = await receive(b, mailbox, (v) => C.openLinkMessage(peer.channel, v));
      const certificate = SignedDeviceCert.parse(
        JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(returned)),
      );
      return await resume({
        kind: 'restore',
        body: { certificate },
        wrapped: await fresh.keys.wrap(body),
      });
    } finally {
      peer.body.fill(0);
    }
  } finally {
    secrets.fill(0);
  }
}
