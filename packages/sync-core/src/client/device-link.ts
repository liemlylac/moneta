import * as C from '@moneta/crypto';
import * as P from '@moneta/protocol';
import { DeviceCert, SignedDeviceCert, fromBase64url, toBase64url } from '@moneta/schema';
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
type Client = Awaited<ReturnType<typeof createRecoveryClient>>;
type Api = Client['api'];
const bytes = z.instanceof(Uint8Array);
async function deliver(api: Api, to: P.InboxAddress, value: Uint8Array) {
  await api.call(send, { body: { to, type: 'link', ciphertext: toBase64url(value) } });
}
interface LinkOptions extends RecoveryOptions {
  signal: AbortSignal;
  wait: (signal: AbortSignal) => Promise<void>;
  onOther: (item: P.InboxItem) => Promise<void>;
  timeoutMs?: number;
}
type LinkContext = Client & { options: LinkOptions; check: () => void };
async function runLink<T>(input: LinkOptions, run: (ctx: LinkContext) => Promise<T>) {
  const ms = z
    .int()
    .min(1)
    .max(2147483647)
    .parse(input.timeoutMs ?? 120000);
  const signal = AbortSignal.any([input.signal, AbortSignal.timeout(ms)]);
  const check = signal.throwIfAborted.bind(signal);
  function guard<A, B>(fn: (v: A) => B) {
    return (v: A) => {
      check();
      return fn(v);
    };
  }
  const { keys } = input;
  const options: LinkOptions = {
    ...input,
    signal,
    keys: {
      generateSigningKey: () => keys.generateSigningKey(),
      securityLevel: () => keys.securityLevel(),
      publicKey: () => keys.publicKey(),
      unwrap: (v) => keys.unwrap(v),
      wrap: (v) => keys.wrap(v),
      sign: guard(keys.sign.bind(keys)),
    },
    send: guard(input.send),
    saveSession: guard(input.saveSession),
    saveEnrollment: guard(input.saveEnrollment),
  };
  check();
  let stop!: () => void;
  const aborted = new Promise<never>((_, reject) => {
    stop = () => {
      reject(signal.reason instanceof Error ? signal.reason : new Error('link canceled'));
    };
    signal.addEventListener('abort', stop);
  });
  try {
    const work = createRecoveryClient(options).then((client) => run({ ...client, options, check }));
    return await Promise.race([work, aborted]);
  } finally {
    signal.removeEventListener('abort', stop);
  }
}
async function receive<T>(
  { api, check, options }: LinkContext,
  mailbox: { ephPubNew?: string },
  open: (value: Uint8Array, item: P.InboxItem) => T,
) {
  const seen = new Set<string>();
  let result: T | undefined;
  let accepted: string | undefined;
  let rejected = false;
  let replay = false;
  for (;;) {
    const ids = new Set<string>();
    check();
    const { messages } = await api.call(list, { body: mailbox });
    for (const raw of messages) {
      const parsed = P.parseInboxItem(raw);
      const id = parsed.ok ? parsed.item.messageId : parsed.messageId;
      check();
      if (parsed.ok && parsed.item.type !== 'link') {
        try {
          await options.onOther(parsed.item);
          ids.add(parsed.item.messageId);
        } catch {
          /* Leave it queued for retry. */
        }
        continue;
      }
      if (id && seen.has(id)) replay = true;
      if (id) ids.add(id);
      if (!parsed.ok) continue;
      const { ciphertext } = parsed.item;
      if (accepted === ciphertext) replay = true;
      if (accepted) continue;
      try {
        result = open(required(fromBase64url(ciphertext)), parsed.item);
        accepted = ciphertext;
      } catch {
        rejected = true;
      }
    }
    if (ids.size) await api.call(ack, { body: { ...mailbox, messageIds: [...ids] } });
    check();
    if (replay) throw new Error('link replay');
    if (result !== undefined) return result;
    if (messages.length < P.MAX_INBOX_PAGE || !ids.size) {
      if (rejected) throw new Error('invalid link message');
      await options.wait(options.signal);
    }
    for (const id of ids) seen.add(id);
  }
}
export function offerDeviceLink(fresh: LinkOptions, showQr: (qr: string) => void) {
  return runLink(fresh, async (ctx) => {
    const { check, api } = ctx;
    const { userId, provisional } = P.Session.parse(fresh.session);
    if (!provisional || fresh.keys.securityLevel() !== 'software')
      throw new Error('link identity mismatch');
    const dsk = C.publicKeyFromJwk(await fresh.keys.publicKey());
    const offer = C.createLinkOffer(fresh.serverName, userId);
    const mailbox = { ephPubNew: toBase64url(offer.qr.ephPubNew) };
    check();
    showQr(C.encodeLinkQr(offer.qr));
    const peer = await receive(ctx, mailbox, (v, item) => {
      const deviceId = required(item.fromDeviceId);
      return { ...C.openFirstLink(v, offer), deviceId };
    });
    try {
      const body = bytes.parse(peer.body);
      C.decodeUserSecrets(body);
      check();
      await deliver(api, { userId, deviceId: peer.deviceId }, C.sealLinkMessage(peer.channel, dsk));
      const returned = await receive(ctx, mailbox, (v) => C.openLinkMessage(peer.channel, v));
      const certificate = SignedDeviceCert.parse(
        JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(returned)),
      );
      return await ctx.resume({
        kind: 'restore',
        body: { certificate },
        wrapped: await fresh.keys.wrap(body),
      });
    } finally {
      peer.body.fill(0);
    }
  });
}
export function acceptDeviceLink(
  old: LinkOptions & { certificate: SignedDeviceCert; wrapped: Uint8Array },
  qr: string,
  confirm: (qr: string) => Promise<boolean>,
) {
  return runLink(old, async (ctx) => {
    const { api, check } = ctx;
    const prior = P.Session.parse(old.session);
    const cert = SignedDeviceCert.parse(old.certificate);
    const { serverName, userId } = cert.object;
    const scanned = C.decodeLinkQr(z.string().parse(qr));
    if (
      prior.provisional ||
      prior.userId !== userId ||
      old.serverName !== serverName ||
      scanned.serverName !== serverName ||
      scanned.userId !== userId
    )
      throw new Error('link identity mismatch');
    const oldPub = C.publicKeyFromJwk(await old.keys.publicKey());
    if (cert.object.dskPub !== toBase64url(oldPub)) throw new Error('link device mismatch');
    check();
    if (!z.boolean().parse(await confirm(qr))) throw new Error('link canceled');
    check();
    const mailbox = { ephPubNew: toBase64url(scanned.ephPubNew) };
    const checkCap = async () => {
      const { devices: entries } = await api.call(devices);
      check();
      if (entries.filter((d) => d.status === 'active').length >= 5)
        throw new Error('device limit reached');
    };
    await checkCap();
    const secrets = bytes.parse(await old.keys.unwrap(bytes.parse(old.wrapped)));
    try {
      check();
      const keys = C.decodeUserSecrets(secrets);
      if (
        !C.deviceIdMatches({ ...cert.object, dskPub: oldPub }) ||
        !C.verifyObject(
          C.deviceCertCodec,
          { ...cert.object, dskPub: oldPub },
          required(fromBase64url(cert.signature)),
          keys.umk.publicKey,
        ).ok
      )
        throw new Error('invalid linking certificate');
      const first = C.sealFirstLink(scanned, { serverName, userId }, secrets);
      await deliver(api, mailbox, first.bytes);
      const reply = await receive(ctx, {}, (v) => C.openLinkMessage(first.channel, v));
      const dskPub = DeviceCert.shape.dskPub.parse(toBase64url(bytes.parse(reply)));
      if (dskPub === cert.object.dskPub) throw new Error('link device mismatch');
      await checkCap();
      check();
      const object = DeviceCert.parse({
        serverName,
        userId,
        deviceId: C.deriveDeviceId({ serverName, userId }, reply),
        securityLevel: 'software',
        createdAt: (old.now ?? Date.now)(),
        dskPub,
      });
      const signed = { ...object, dskPub: reply };
      const signature = toBase64url(C.signObject(C.deviceCertCodec, signed, keys.umk.secretKey));
      const encoded = new TextEncoder().encode(JSON.stringify({ object, signature }));
      await deliver(api, mailbox, C.sealLinkMessage(first.channel, encoded));
    } finally {
      secrets.fill(0);
    }
  });
}
