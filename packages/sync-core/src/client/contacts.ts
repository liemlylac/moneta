import {
  crossSignVerified,
  deriveSas,
  generateSasKeyPair,
  handleClaimCodec,
  openInboxMessage,
  sasCommitment,
  sasDigits,
  sealInboxMessage,
  signObject,
  verifyObject,
  type AuthorContext,
  type DeviceKeyStore,
  type UserKeys,
} from '@moneta/crypto';
import {
  CONTACTS_ENDPOINTS,
  KEYS_ENDPOINTS,
  USERS_ENDPOINTS,
  parseInboxItem,
  type Directory,
} from '@moneta/protocol';
import {
  ContactPayload,
  CrossSignPayload,
  DeviceCert,
  HandleClaim,
  UserId,
  Username,
  fromBase64url,
  toBase64url as encode,
} from '@moneta/schema';
import { z } from 'zod';
import type { TrustStore } from '../local/trust-store.js';
import { mergeDirectory, type DirectoryContext } from '../sync/directory.js';
import type { createRequestClient } from './request.js';

const rows = [...CONTACTS_ENDPOINTS, ...KEYS_ENDPOINTS, ...USERS_ENDPOINTS];
type Row = (typeof rows)[number];
const endpoint = <I extends Row['id']>(id: I) =>
  rows.find((r) => r.id === id) as Extract<Row, { id: I }>;
function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('contact_check_failed');
}
function bytes(s: string) {
  const b = fromBase64url(s);
  check(b);
  return b;
}

interface Ports extends DirectoryContext {
  call: ReturnType<typeof createRequestClient>['call'];
  trust: TrustStore;
  keys: UserKeys;
  signer: AuthorContext;
  store: DeviceKeyStore;
  now(): number;
  // Verified live winners only. Writes include local evidence ingestion before resolving.
  live(): Promise<ReadonlyMap<string, unknown>>;
  write(
    payload: ContactPayload | z.output<typeof CrossSignPayload>,
    recordId?: string,
  ): Promise<void>;
  // Local approval is required even if the relay reports delivery permission.
  accepted(userId: string): boolean;
}

export function createContacts(p: Ports) {
  const { ownUser: me, keys, trust, call } = p;
  const { serverName } = me;
  const pending = new Map<string, symbol>();
  const own = { ...me, umkPub: keys.umk.publicKey };
  async function claim(name: string) {
    const object = HandleClaim.parse({ ...me, username: Username.parse(name), issuedAt: p.now() });
    const signature = encode(signObject(handleClaimCodec, object, keys.umk.secretKey));
    await call(endpoint('users.claimUsername'), { body: { handleClaim: { object, signature } } });
  }
  async function live(userId: string) {
    return [...(await p.live())].flatMap(([id, value]) => {
      const c = ContactPayload.parse(value);
      return c.userId === userId && c.serverName === serverName ? [{ id, c }] : [];
    });
  }
  async function save(d: Directory, verified: boolean) {
    const records = await live(d.userId);
    const payload = ContactPayload.parse({
      kind: 'contact',
      userId: d.userId,
      serverName,
      umkPub: d.umkPub,
      verified,
      pinnedAt: p.now(),
    });
    if (!records.length) await p.write(payload);
    for (const { id, c } of records)
      if (verified || c.umkPub !== d.umkPub) await p.write(payload, id);
  }
  async function checked(d: Directory, userId: string) {
    check(d.serverName === serverName && d.userId === userId && userId !== me.userId);
    const peer = { userId, serverName };
    const result = await mergeDirectory(trust, p, peer, d);
    const { recipient, warnings } = result;
    if (!recipient) throw Object.assign(new Error('contact_check_failed'), { warnings });
    if (warnings.some((w) => w.code === 'W1') && (await live(userId)).length) await save(d, false);
    return { d, peer, recipient, warnings, certs: result.certs, revocations: result.revocations };
  }
  async function directory(id: string) {
    const userId = UserId.parse(id);
    return checked(await call(endpoint('keys.directory'), { params: { userId } }), userId);
  }
  async function lookup(handle: string, expected?: string) {
    const [, raw, host] = z
      .string()
      .regex(/^@([^@:]+):([^@:]+)$/)
      .parse(handle)
      .split(/[@:]/);
    check(host === serverName);
    const username = Username.parse(raw);
    const d = await call(endpoint('users.lookup'), { query: { username } });
    if (expected !== undefined) check(d.userId === UserId.parse(expected));
    const { object, signature } = d.handleClaim;
    check(
      object.username === username &&
        object.serverName === serverName &&
        object.userId === d.userId &&
        verifyObject(handleClaimCodec, object, bytes(signature), bytes(d.umkPub)).ok,
    );
    const { warnings } = await checked(d, d.userId);
    return { userId: d.userId, username, warnings };
  }
  async function request(handle: string, expected: string) {
    const { userId, username } = await lookup(handle, UserId.parse(expected));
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
    UserId.parse(userId);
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
    DeviceCert.shape.deviceId.parse(deviceId);
    let transactionId = DeviceCert.shape.deviceId.optional().parse(start);
    const ephemeral = generateSasKeyPair();
    const epk = ephemeral.publicKey;
    const { d, peer } = await directory(userId);
    check((await live(userId)).length);
    const session = Symbol();
    pending.set(userId, session);
    const other = { ...peer, umkPub: bytes(d.umkPub) };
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
      const ciphertext = await sealInboxMessage(
        { transactionId, type: 'sas', step, body },
        p.signer,
        { ...peer, deviceId },
        {
          ...other,
          trust: 'pinned',
          binding: { ...peer, uekPub: r.recipient.uekPub },
          bindingSig: bytes(r.d.uekBinding.signature),
        },
        p.store,
      );
      await call(endpoint('keys.inboxSend'), {
        body: { to: { userId, deviceId }, type: 'sas', ciphertext: encode(ciphertext) },
      });
    }
    if (transactionId) await send('commitment', sasCommitment(transactionId, epk));
    let commitment: Uint8Array | undefined;
    let busy = false,
      closed = false;
    async function poll() {
      check(!busy && !closed);
      busy = true;
      try {
        const { messages } = await call(endpoint('keys.inboxList'), { body: {} });
        const { cert, revocations } = await current();
        let invalid = false;
        for (const raw of messages) {
          const entry = parseInboxItem(raw);
          if (!entry.ok || entry.item.type !== 'sas' || entry.item.fromDeviceId !== deviceId)
            continue;
          const { messageId, ciphertext } = entry.item;
          const step = start ? 'epk_b' : commitment ? 'epk_a' : 'commitment';
          const msg = await openInboxMessage(
            bytes(ciphertext),
            {
              type: 'sas',
              step,
              sender: peer,
              fromDeviceId: deviceId,
              ...(transactionId ? { transactionId } : {}),
            },
            p.signer.cert,
            keys.uek.secretKey,
            async () => ({
              ...cert,
              author: { ...other, trust: 'pinned' },
              revocation: revocations,
            }),
          ).catch(() => undefined);
          if (!msg) {
            invalid = true;
            await call(endpoint('keys.inboxAck'), { body: { messageIds: [messageId] } });
            continue;
          }
          transactionId = msg.transactionId;
          await call(endpoint('keys.inboxAck'), { body: { messageIds: [messageId] } });
          if (step === 'commitment') {
            commitment = msg.body;
            await send('epk_b', epk);
            return;
          }
          closed = true;
          const digits = sasDigits(
            deriveSas({
              transactionId,
              ownSecret: ephemeral.secretKey,
              ...(start
                ? { a: own, b: other, epkA: epk, epkB: msg.body }
                : {
                    a: other,
                    b: own,
                    epkA: msg.body,
                    epkB: epk,
                    ...(commitment ? { commitment } : {}),
                  }),
            }),
          );
          if (start) await send('epk_a', epk);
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
              const { signature } = crossSignVerified(other, keys.umk.secretKey);
              await p.write(
                CrossSignPayload.parse({
                  kind: 'cross_sign',
                  object: { ...peer, umkPub: d.umkPub },
                  signature: encode(signature),
                }),
              );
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
