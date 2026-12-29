import {
  deviceCertCodec,
  generateUserKeys,
  MemoryKeyStore,
  publicKeyFromJwk,
  signObject,
  uekBindingCodec,
  verifyObject,
  crossSignCodec,
  sealInboxMessage,
} from '@moneta/crypto';
import { type Directory, type Endpoint, type InboxItem } from '@moneta/protocol';
import {
  type ContactPayload,
  type CrossSignPayload,
  toBase64url as enc,
  fromBase64url,
} from '@moneta/schema';
import { expect, it } from 'vitest';
import { createContacts } from '../../src/client/contacts.js';
import { MemoryTrustStore } from '../../src/local/trust-store.js';
import type { CallInput } from '../../src/client/request.js';

const uuid = (i: number) => '01890a5d-ac96-774b-bcce-b302099a805' + String(i);
const tx = uuid(3);
async function device(userId: string, deviceId: string) {
  const ownUser = { userId, serverName: 'a.example' };
  const store = new MemoryKeyStore(),
    trust = new MemoryTrustStore(),
    keys = generateUserKeys();
  const cert = {
    ...ownUser,
    deviceId,
    dskPub: publicKeyFromJwk(await store.generateSigningKey()),
    securityLevel: store.securityLevel(),
    createdAt: 1,
  };
  const sign = keys.umk.secretKey;
  const certSig = signObject(deviceCertCodec, cert, sign);
  const author = { ...ownUser, umkPub: keys.umk.publicKey, trust: 'verified' as const };
  await trust.pin('own', { ...ownUser, umkPub: author.umkPub });
  const binding = { ...ownUser, uekPub: keys.uek.publicKey };
  const bindingSig = signObject(uekBindingCodec, binding, sign);
  const d: Directory = {
    ...ownUser,
    umkPub: enc(author.umkPub),
    uekBinding: { object: { ...ownUser, uekPub: enc(binding.uekPub) }, signature: enc(bindingSig) },
    devices: [{ object: { ...cert, dskPub: enc(cert.dskPub) }, signature: enc(certSig) }],
    revocations: [],
    rotations: [],
  };
  return {
    d,
    store,
    trust,
    keys,
    ownUser,
    signer: { cert, certSig, author },
    recipient: { ...author, binding, bindingSig },
    messages: [] as InboxItem[],
  };
}
type Device = Awaited<ReturnType<typeof device>>;
function client(local: Device, peer: Device) {
  const records = new Map<string, ContactPayload>(),
    writes: (ContactPayload | CrossSignPayload)[] = [];
  const state = { approved: false, blocked: false, pending: false };
  async function call(e: Endpoint, input: CallInput = {}) {
    e.params?.parse(input.params);
    e.query?.parse(input.query);
    const body = e.body?.parse(input.body) as Directory & InboxItem & { messageIds: string[] };
    let result: unknown = {};
    switch (e.id) {
      case 'users.claimUsername':
        Object.assign(local.d, body);
        break;
      case 'users.lookup':
      case 'keys.directory':
        result = peer.d;
        break;
      case 'contacts.listBlocks':
        result = { userIds: state.blocked ? [peer.d.userId] : [] };
        break;
      case 'contacts.list':
        result = { requests: [], sent: [{ userId: peer.d.userId, accepted: !state.pending }] };
        break;
      case 'keys.inboxSend': {
        const messageId = uuid(peer.messages.length + 4);
        peer.messages.push({ ...body, messageId, fromDeviceId: local.signer.cert.deviceId });
        result = { messageId };
        break;
      }
      case 'keys.inboxList':
        result = { messages: [{}, ...local.messages] };
        break;
      case 'keys.inboxAck':
        local.messages = local.messages.filter((m) => !body.messageIds.includes(m.messageId));
        break;
    }
    return e.response.parse(result);
  }
  const api = createContacts({
    ...local,
    call: call as Parameters<typeof createContacts>[0]['call'],
    heldCerts: [],
    openEvidence: async () => undefined,
    now: () => 10,
    live: async () => records,
    accepted: () => state.approved,
    async write(payload, id = uuid(7)) {
      writes.push(payload);
      if (payload.kind === 'contact') records.set(id, payload);
    },
  });
  return { ...api, state, records, writes };
}
const handle = '@Bob:a.example';
async function pair() {
  const a = await device('u_alice', uuid(1)),
    b = await device('u_bob', uuid(2));
  const alice = client(a, b),
    bob = client(b, a);
  await bob.claim('BOB');
  await alice.request(handle, b.d.userId);
  await bob.accept(a.d.userId);
  const first = await alice.sas(b.d.userId, uuid(2), tx);
  const second = await bob.sas(a.d.userId, uuid(1));
  await second();
  const shown = await first();
  if (!shown) throw new Error('missing digits');
  return { a, b, alice, bob, shown, second, first };
}
it('binds both devices and signs only after each local decision', async () => {
  const { a, b, alice, bob, shown, second, first } = await pair();
  const other = await second();
  expect(other?.digits).toEqual(shown.digits);
  expect(other?.transactionId).toBe(tx);
  expect(bob.writes).toHaveLength(1);
  alice.records.set(uuid(8), alice.records.get(uuid(7))!);
  await shown.confirm(true);
  expect([...alice.records.values()].map((c) => c.verified)).toEqual([true, true]);
  expect(bob.writes).toHaveLength(1);
  await other?.confirm(true);
  for (const [side, own, peer] of [
    [alice, a, b],
    [bob, b, a],
  ] as const) {
    const signed = side.writes.at(-1);
    if (signed?.kind !== 'cross_sign') throw new Error('missing signature');
    expect(signed.object).toEqual({ ...peer.ownUser, umkPub: peer.d.umkPub });
    expect(
      verifyObject(
        crossSignCodec,
        { ...peer.ownUser, umkPub: peer.keys.umk.publicKey },
        fromBase64url(signed.signature)!,
        own.keys.umk.publicKey,
      ),
    ).toEqual({ ok: true });
  }
  await expect(first()).rejects.toThrow('contact_check_failed');
});
it('rejects a signed reveal inconsistent with the commitment', async () => {
  const { a, b, bob, second } = await pair();
  b.messages[0]!.ciphertext = enc(
    await sealInboxMessage(
      { type: 'sas', step: 'epk_a', body: new Uint8Array(32).fill(3), transactionId: tx },
      a.signer,
      b.signer.cert,
      b.recipient,
      a.store,
    ),
  );
  await expect(second()).rejects.toThrow(/commitment/);
  expect(bob.writes).toHaveLength(1);
});
it('closes on cancel or replacement before consent', async () => {
  const { a, b, alice, bob, shown, second } = await pair();
  const other = await second();
  await shown.confirm(false);
  alice.state.approved = true;
  await expect(alice.invite(b.d.userId)).rejects.toThrow('contact_check_failed');
  await expect(shown.confirm(true)).rejects.toThrow();
  a.d.umkPub = b.d.umkPub;
  await expect(other?.confirm(true)).rejects.toThrow();
  expect(alice.writes).toHaveLength(1);
  expect(bob.writes).toHaveLength(1);
  expect((await b.trust.getPin('contact', a.ownUser))?.umkPub).toEqual(a.keys.umk.publicKey);
});
it('requires local approval, live evidence and no delivery veto', async () => {
  const { alice, b, shown } = await pair();
  await shown.confirm(true);
  const invite = () => alice.invite(b.d.userId);
  await expect(invite()).rejects.toThrow();
  alice.state.approved = true;
  alice.state.pending = true;
  await expect(invite()).rejects.toThrow();
  alice.state.pending = false;
  alice.state.blocked = true;
  await expect(invite()).rejects.toThrow();
  alice.state.blocked = false;
  expect(await invite()).toEqual({ ...b.ownUser, uekPub: b.keys.uek.publicKey });
  alice.records.clear();
  await expect(invite()).rejects.toThrow();
});
it('skips a bad envelope and refuses a superseded comparison', async () => {
  const { a, b, bob, second } = await pair();
  b.messages.unshift({ ...b.messages[0]!, ciphertext: 'AQ', messageId: uuid(9) });
  const match = await second();
  expect(match?.transactionId).toBe(tx);
  await bob.sas(a.d.userId, uuid(1));
  await expect(match?.confirm(true)).rejects.toThrow('contact_check_failed');
  expect(bob.writes).toHaveLength(1);
});
