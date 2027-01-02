import { fixtureDevice } from '../support/device-id.js';
import * as crypto from '@moneta/crypto';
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

const { signObject } = crypto;
const uuid = (i: number) => '01890a5d-ac96-774b-bcce-b302099a805' + String(i);
const tx = uuid(3);
async function device(userId: string) {
  const ownUser = { userId, serverName: 'a.example' };
  const { store, deviceId, dskPub } = await fixtureDevice(ownUser);
  const trust = new MemoryTrustStore(),
    keys = crypto.generateUserKeys();
  const cert = { ...ownUser, deviceId, dskPub, securityLevel: store.securityLevel(), createdAt: 1 };
  const sign = keys.umk.secretKey;
  const certSig = signObject(crypto.deviceCertCodec, cert, sign);
  const author = { ...ownUser, umkPub: keys.umk.publicKey, trust: 'verified' as const };
  await trust.pin('own', { ...ownUser, umkPub: author.umkPub });
  const binding = { ...ownUser, uekPub: keys.uek.publicKey };
  const bindingSig = signObject(crypto.uekBindingCodec, binding, sign);
  const d: Directory = {
    ...ownUser,
    umkPub: enc(author.umkPub),
    uekBinding: { object: { ...ownUser, uekPub: enc(binding.uekPub) }, signature: enc(bindingSig) },
    devices: [{ object: { ...cert, dskPub: enc(cert.dskPub) }, signature: enc(certSig) }],
    revocations: [],
    rotations: [],
  };
  const signer = { cert, certSig, author },
    recipient = { ...author, binding, bindingSig };
  const messages: InboxItem[] = [];
  return { d, store, trust, keys, ownUser, signer, recipient, messages };
}
type Device = Awaited<ReturnType<typeof device>>;
function client(local: Device, peer: Device) {
  const records = new Map<string, ContactPayload>(),
    writes: (ContactPayload | CrossSignPayload)[] = [];
  const forwarded: string[] = [];
  const state = {
    fail: false,
    approved: false,
    blocked: false,
    pending: false,
  };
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
        if (state.fail) throw new Error('offline');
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
    async handoff(item) {
      forwarded.push(item.messageId);
      if (item.type === 'link') throw new Error('busy');
    },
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
  return { ...api, state, records, writes, forwarded };
}
const handle = '@Bob:a.example';
async function peers() {
  const a = await device('u_alice'),
    b = await device('u_bob');
  const alice = client(a, b),
    bob = client(b, a);
  await bob.claim('BOB');
  return { a, b, alice, bob };
}
async function setup() {
  const { a, b, alice, bob } = await peers();
  await alice.request(handle, b.d.userId);
  await bob.accept(a.d.userId);
  const first = await alice.sas(b.d.userId, b.signer.cert.deviceId, tx);
  const second = await bob.sas(a.d.userId, a.signer.cert.deviceId);
  return { a, b, alice, bob, first, second };
}
async function pair() {
  const { a, b, alice, bob, first, second } = await setup();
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
      crypto.verifyObject(
        crypto.crossSignCodec,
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
    await crypto.sealInboxMessage(
      { type: 'sas', step: 'epk_a', body: new Uint8Array(32).fill(3), transactionId: tx },
      a.signer,
      b.signer.cert,
      b.recipient,
      a.store,
    ),
  );
  await expect(second()).rejects.toThrow(/commitment/);
  bob.state.approved = true;
  await expect(bob.invite(a.d.userId)).rejects.toThrow('contact_check_failed');
  expect((await b.trust.getPin('contact', a.ownUser))?.umkPub).toEqual(a.keys.umk.publicKey);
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
  await bob.sas(a.d.userId, a.signer.cert.deviceId);
  await expect(match?.confirm(true)).rejects.toThrow('contact_check_failed');
  expect(bob.writes).toHaveLength(1);
});
it('hands off the whole page and retries both replies before acknowledging', async () => {
  const { a, b, alice, bob, first, second } = await setup();
  const commitment = b.messages[0]!;
  const link = { ...commitment, type: 'link' as const, messageId: uuid(8) };
  b.messages.unshift(link);
  b.messages.push({ ...commitment, fromDeviceId: uuid(6), messageId: uuid(9) });
  bob.state.fail = true;
  await expect(second()).rejects.toThrow('offline');
  expect(bob.forwarded).toEqual([uuid(8), uuid(9)]);
  expect(b.messages).toEqual([link, commitment]);
  bob.state.fail = false;
  await second();
  expect(b.messages).toEqual([link]);
  const reply = [...a.messages];
  alice.state.fail = true;
  await expect(first()).rejects.toThrow('offline');
  expect(a.messages).toEqual(reply);
  alice.state.fail = false;
  const match = await first();
  expect(a.messages).toEqual([]);
  expect(match?.transactionId).toBe(tx);
  expect((await second())?.digits).toEqual(match?.digits);
});
it.each(['commitment', 'epk_b'] as const)(
  'closes permanently on changed %s after send failure',
  async (step) => {
    const { a, b, alice, bob, first, second } = await setup();
    if (step === 'epk_b') await second();
    const [local, peer, api, poll] =
      step === 'commitment' ? ([b, a, bob, second] as const) : ([a, b, alice, first] as const);
    api.state.approved = true;
    api.state.fail = true;
    await expect(poll()).rejects.toThrow('offline');
    api.state.fail = false;
    const original = local.messages[0]!;
    const { publicKey } = crypto.generateSasKeyPair();
    const body = step === 'commitment' ? crypto.sasCommitment(tx, publicKey) : publicKey;
    const ciphertext = await crypto.sealInboxMessage(
      { type: 'sas', step, body, transactionId: tx },
      peer.signer,
      local.signer.cert,
      local.recipient,
      peer.store,
    );
    local.messages = [{ ...original, ciphertext: enc(ciphertext) }];
    await expect(poll()).rejects.toThrow('contact_check_failed');
    local.messages = [original];
    await expect(poll()).rejects.toThrow('contact_check_failed');
    expect(peer.messages).toEqual([]);
    expect(api.writes).toHaveLength(1);
    await expect(api.invite(peer.d.userId)).rejects.toThrow('contact_check_failed');
  },
);
it('refuses consent after peer revocation', async () => {
  const { alice, b, shown } = await pair();
  const reason = 'retired' as const;
  const object = {
    ...b.ownUser,
    deviceId: b.signer.cert.deviceId,
    reason,
    revokedAt: 2,
    cutoffs: [],
  };
  const signature = enc(signObject(crypto.deviceRevocationCodec, object, b.keys.umk.secretKey));
  b.d.revocations.push({ object, signature });
  await expect(shown.confirm(true)).rejects.toThrow('contact_check_failed');
  expect(alice.writes).toHaveLength(1);
});
it('requires a signed rotation, rewrites both winners and verifies the new key', async () => {
  const { a, b, alice, shown } = await pair();
  await shown.confirm(true);
  alice.state.approved = true;
  const old = alice.records.get(uuid(7))!;
  alice.records.set(uuid(8), old);
  const { publicKey: oldUmkPub, secretKey: oldSecret } = b.keys.umk;
  Object.assign(b, await device(b.d.userId));
  const bob = client(b, a);
  await bob.accept(a.d.userId);
  const invite = () => alice.invite(b.d.userId);
  await expect(invite()).rejects.toThrow('contact_check_failed');
  expect((await a.trust.getPin('contact', b.ownUser))?.umkPub).toEqual(oldUmkPub);
  expect([...alice.records.values()]).toEqual([old, old]);
  const { umk, uek } = b.keys;
  const body = { ...b.ownUser, oldUmkPub, newUmkPub: umk.publicKey, newUekPub: uek.publicKey };
  const sign = (key: Uint8Array) => enc(signObject(crypto.umkRotationCodec, body, key));
  const signatures = { old: sign(oldSecret), new: sign(umk.secretKey) };
  const newUmkPub = b.d.umkPub,
    newUekPub = enc(uek.publicKey);
  const object = { ...b.ownUser, oldUmkPub: enc(oldUmkPub), newUmkPub, newUekPub };
  b.d.rotations.push({ object, signatures });
  expect((await invite()).uekPub).toEqual(body.newUekPub);
  const updated = { ...old, umkPub: b.d.umkPub, verified: false };
  expect([...alice.records.values()]).toEqual([updated, updated]);
  alice.records.set(uuid(8), old);
  await expect(invite()).rejects.toThrow('contact_check_failed');
  alice.records.set(uuid(8), updated);
  const first = await alice.sas(b.d.userId, b.signer.cert.deviceId, uuid(5));
  const second = await bob.sas(a.d.userId, a.signer.cert.deviceId);
  await second();
  const match = await first();
  expect((await second())?.digits).toEqual(match?.digits);
  await match?.confirm(true);
  expect([...alice.records.values()]).toEqual(
    [updated, updated].map((c) => ({ ...c, verified: true })),
  );
  expect(alice.writes.at(-1)).toMatchObject({ kind: 'cross_sign', object: { umkPub: b.d.umkPub } });
});
it('pins the normalized exact match', async () => {
  const { a, b, alice } = await peers();
  expect(await alice.lookup(handle)).toEqual({
    userId: b.d.userId,
    username: 'bob',
    warnings: [{ code: 'W11', ...b.ownUser }],
  });
  expect(await a.trust.getPin('contact', b.ownUser)).toEqual({
    ...b.ownUser,
    umkPub: b.keys.umk.publicKey,
  });
});
it.each([
  { userId: 'u_bobby' },
  { username: 'bobby' },
  { serverName: 'b.example' },
  { issuedAt: 2 },
])('rejects inconsistent claim %o before pinning', async (change) => {
  const { a, alice: api, b } = await peers();
  const { object } = b.d.handleClaim!;
  Object.assign(object, change);
  if (!('issuedAt' in change))
    b.d.handleClaim!.signature = enc(
      signObject(crypto.handleClaimCodec, object, b.keys.umk.secretKey),
    );
  await expect(api.request(handle, b.d.userId)).rejects.toThrow('contact_check_failed');
  expect(await a.trust.getPin('contact', b.ownUser)).toBeUndefined();
  expect(api.writes).toEqual([]);
});
it('rejects retargeting, wrong directory identity, bad binding and replacement', async () => {
  const { a, alice: api, b } = await peers();
  const { d } = b;
  await expect(api.request(handle, 'u_bobby')).rejects.toThrow();
  await expect(api.accept('u_bobby')).rejects.toThrow();
  const sig = d.uekBinding.signature;
  d.uekBinding.signature = d.handleClaim!.signature;
  await expect(api.accept(b.d.userId)).rejects.toThrow();
  expect(await a.trust.getPin('contact', b.ownUser)).toBeUndefined();
  d.uekBinding.signature = sig;
  const pin = { ...b.ownUser, umkPub: crypto.generateUserKeys().umk.publicKey };
  await a.trust.pin('contact', pin);
  await expect(api.lookup(handle)).rejects.toThrow();
  expect(await a.trust.getPin('contact', b.ownUser)).toEqual(pin);
  expect(api.writes).toEqual([]);
});
