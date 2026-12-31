import * as crypto from '@moneta/crypto';
import * as protocol from '@moneta/protocol';
import * as schema from '@moneta/schema';
import { z } from 'zod';
import type { TrustStore } from '../local/trust-store.js';
import { mergeDirectory, type DirectoryContext } from '../sync/directory.js';
import type { createRequestClient } from './request.js';

const encode = schema.toBase64url;
const { CONTACTS_ENDPOINTS, KEYS_ENDPOINTS, USERS_ENDPOINTS } = protocol;
const rows = [...CONTACTS_ENDPOINTS, ...KEYS_ENDPOINTS, ...USERS_ENDPOINTS];
type Row = (typeof rows)[number];
const endpoint = <I extends Row['id']>(id: I) =>
  rows.find((r) => r.id === id) as Extract<Row, { id: I }>;
function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('contact_check_failed');
}
function bytes(s: string) {
  const b = schema.fromBase64url(s);
  check(b);
  return b;
}

interface Ports extends DirectoryContext {
  call: ReturnType<typeof createRequestClient>['call'];
  trust: TrustStore;
  keys: crypto.UserKeys;
  signer: crypto.AuthorContext;
  store: crypto.DeviceKeyStore;
  handoff(item: protocol.InboxItem): Promise<void>;
  now(): number;
  // Verified live winners only. Writes include local evidence ingestion before resolving.
  live(): Promise<ReadonlyMap<string, unknown>>;
  write(
    payload: schema.ContactPayload | z.output<typeof schema.CrossSignPayload>,
    recordId?: string,
  ): Promise<void>;
  // Local approval is required even if the relay reports delivery permission.
  accepted(userId: string): boolean;
}

export function createContacts(p: Ports) {
  const { ownUser: me, keys, trust, call } = p;
  const { serverName } = me;
  const { umk, uek } = keys;
  const pending = new Map<string, symbol>();
  const own = { ...me, umkPub: umk.publicKey };
  async function claim(name: string) {
    const username = schema.Username.parse(name);
    const object = schema.HandleClaim.parse({ ...me, username, issuedAt: p.now() });
    const signature = encode(crypto.signObject(crypto.handleClaimCodec, object, umk.secretKey));
    await call(endpoint('users.claimUsername'), { body: { handleClaim: { object, signature } } });
  }
  async function live(userId: string) {
    return [...(await p.live())].flatMap(([id, value]) => {
      const c = schema.ContactPayload.parse(value);
      return c.userId === userId && c.serverName === serverName ? [{ id, c }] : [];
    });
  }
  async function save(d: protocol.Directory, verified: boolean) {
    const records = await live(d.userId);
    const { userId, umkPub } = d;
    const contact = { kind: 'contact', userId, serverName, umkPub, verified, pinnedAt: p.now() };
    const payload = schema.ContactPayload.parse(contact);
    if (!records.length) await p.write(payload);
    for (const { id, c } of records)
      if (verified || c.umkPub !== d.umkPub) await p.write(payload, id);
  }
  async function checked(d: protocol.Directory, userId: string) {
    check(d.serverName === serverName && d.userId === userId && userId !== me.userId);
    const peer = { userId, serverName };
    const result = await mergeDirectory(trust, p, peer, d);
    const { recipient, warnings, certs, revocations } = result;
    if (!recipient) throw Object.assign(new Error('contact_check_failed'), { warnings });
    if (warnings.some((w) => w.code === 'W1') && (await live(userId)).length) await save(d, false);
    return { d, peer, recipient, warnings, certs, revocations };
  }
  async function directory(id: string) {
    const userId = schema.UserId.parse(id);
    return checked(await call(endpoint('keys.directory'), { params: { userId } }), userId);
  }
  async function lookup(handle: string, expected?: string) {
    const exact = z.string().regex(/^@[^@:]+:[^@:]+$/);
    const [, raw, host] = exact.parse(handle).split(/[@:]/);
    check(host === serverName);
    const username = schema.Username.parse(raw);
    const d = await call(endpoint('users.lookup'), { query: { username } });
    if (expected !== undefined) check(d.userId === schema.UserId.parse(expected));
    const { object, signature } = d.handleClaim;
    check(
      object.username === username &&
        object.serverName === serverName &&
        object.userId === d.userId &&
        crypto.verifyObject(crypto.handleClaimCodec, object, bytes(signature), bytes(d.umkPub)).ok,
    );
    const { warnings } = await checked(d, d.userId);
    return { userId: d.userId, username, warnings };
  }
  async function request(handle: string, expected: string) {
    const { userId, username } = await lookup(handle, schema.UserId.parse(expected));
    const { d } = await directory(userId);
    await call(endpoint('contacts.request'), { body: { userId, username } });
    await save(d, false);
  }
  async function accept(userId: string) {
    const { d } = await directory(userId);
    await call(endpoint('contacts.accept'), { params: { userId } });
    await save(d, false);
  }
  async function invite(userId: string) {
    schema.UserId.parse(userId);
    const { userIds } = await call(endpoint('contacts.listBlocks'));
    const { sent } = await call(endpoint('contacts.list'));
    check(!userIds.includes(userId) && !sent.some((s) => s.userId === userId && !s.accepted));
    const { recipient, d } = await directory(userId);
    const records = await live(userId);
    check(
      !pending.has(userId) &&
        z.boolean().parse(p.accepted(userId)) &&
        records.length &&
        records.every(({ c }) => c.umkPub === d.umkPub),
    );
    return recipient;
  }

  // Supply a fresh UUIDv7 to initiate. A responder learns it from the signed commitment.
  async function sas(userId: string, deviceId: string, start?: string) {
    const uuid = schema.DeviceCert.shape.deviceId;
    uuid.parse(deviceId);
    let transactionId = uuid.optional().parse(start);
    const { publicKey: epk, secretKey: ownSecret } = crypto.generateSasKeyPair();
    const { d, peer } = await directory(userId);
    const target = { ...peer, deviceId };
    check((await live(userId)).length);
    const session = Symbol();
    pending.set(userId, session);
    const other = { ...peer, umkPub: bytes(d.umkPub) };
    const author = { ...other, trust: 'pinned' as const };
    async function current() {
      const next = await call(endpoint('keys.directory'), { params: { userId } });
      check(next.umkPub === d.umkPub);
      const r = await checked(next, userId);
      const cert = r.certs.find(
        (c) => c.cert.deviceId === deviceId && encode(c.umkPub) === d.umkPub,
      );
      check(cert && !r.revocations.devices.has(deviceId));
      check(pending.get(userId) === session);
      return { ...r, cert };
    }
    async function send(step: 'commitment' | 'epk_a' | 'epk_b', body: Uint8Array) {
      check(transactionId);
      const r = await current();
      const ciphertext = await crypto.sealInboxMessage(
        { transactionId, type: 'sas', step, body },
        p.signer,
        target,
        {
          ...author,
          binding: { ...peer, uekPub: r.recipient.uekPub },
          bindingSig: bytes(r.d.uekBinding.signature),
        },
        p.store,
      );
      await call(endpoint('keys.inboxSend'), {
        body: { to: { userId, deviceId }, type: 'sas', ciphertext: encode(ciphertext) },
      });
    }
    if (transactionId) await send('commitment', crypto.sasCommitment(transactionId, epk));
    let commitment: Uint8Array | undefined;
    let retryBody: string | undefined;
    let busy = false,
      closed = false;
    async function poll() {
      check(!busy && !closed);
      busy = true;
      try {
        const { messages } = await call(endpoint('keys.inboxList'), { body: {} });
        const ack = (id: string) => call(endpoint('keys.inboxAck'), { body: { messageIds: [id] } });
        const owned: protocol.InboxItem[] = [];
        for (const raw of messages) {
          const entry = protocol.parseInboxItem(raw);
          if (!entry.ok) continue;
          const item = entry.item;
          if (item.type === 'sas' && item.fromDeviceId === deviceId) owned.push(item);
          else {
            try {
              await p.handoff(item);
            } catch {
              continue;
            }
            await ack(item.messageId);
          }
        }
        const { cert, revocations } = await current();
        let invalid = false;
        for (const { messageId, ciphertext } of owned) {
          const step = start ? 'epk_b' : commitment ? 'epk_a' : 'commitment';
          const msg = await crypto
            .openInboxMessage(
              bytes(ciphertext),
              {
                type: 'sas',
                step,
                sender: peer,
                fromDeviceId: deviceId,
                ...(transactionId ? { transactionId } : {}),
              },
              p.signer.cert,
              uek.secretKey,
              async () => ({
                ...cert,
                author,
                revocation: revocations,
              }),
            )
            .catch(() => undefined);
          if (!msg) {
            invalid = true;
            await ack(messageId);
            continue;
          }
          // A failed send may already have exposed our ephemeral public key.
          const body = encode(msg.body);
          retryBody ??= body;
          if (retryBody !== body) closed = true;
          check(!closed);
          transactionId = msg.transactionId;
          if (step === 'commitment') {
            await send('epk_b', epk);
            commitment = msg.body;
            retryBody = undefined;
            await ack(messageId);
            return;
          }
          const reveal = commitment ? { commitment } : {};
          const sides = start
            ? { a: own, b: other, epkA: epk, epkB: msg.body }
            : { a: other, b: own, epkA: msg.body, epkB: epk, ...reveal };
          const digits = crypto.sasDigits(crypto.deriveSas({ transactionId, ownSecret, ...sides }));
          if (start) await send('epk_a', epk);
          await ack(messageId);
          closed = true;
          let decided = false;
          return {
            digits,
            transactionId,
            async confirm(bothAgreed: boolean) {
              check(!decided);
              decided = true;
              if (!z.boolean().parse(bothAgreed)) return;
              await current();
              await save(d, true);
              const signed = crypto.crossSignVerified(other, umk.secretKey);
              const object = { ...peer, umkPub: d.umkPub };
              const signature = encode(signed.signature);
              const proof = { kind: 'cross_sign', object, signature };
              await p.write(schema.CrossSignPayload.parse(proof));
              await trust.repin('contact', other.umkPub, other);
              if (pending.get(userId) === session) pending.delete(userId);
            },
          };
        }
        check(!invalid);
      } finally {
        busy = false;
      }
    }
    return poll;
  }
  return { claim, lookup, request, accept, invite, sas };
}
