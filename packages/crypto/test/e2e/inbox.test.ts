import { expect, it } from 'vitest';
import { lp } from '../../src/encoding.js';
import { decodeFields } from '../../src/recovery.js';
import {
  createLinkOffer,
  crossSignVerified,
  decodeLinkQr,
  decodeUserSecrets,
  deriveSas,
  deviceCertCodec,
  encodeLinkQr,
  encodeUserSecrets,
  generateSasKeyPair,
  generateUserKeys,
  MemoryKeyStore,
  openFirstLink,
  openInboxMessage,
  openLinkMessage,
  publicKeyFromJwk,
  sasCommitment,
  sasEmoji,
  sealFirstLink,
  sealInboxMessage,
  sealLinkMessage,
  signObject,
  uekBindingCodec,
  verifyObject,
  crossSignCodec,
  type InboxMessage,
  type InboxExpectation,
} from '../../src/index.js';

const tx = '01890a5d-ac96-774b-bcce-b302099a8057';
async function party(userId: string, serverName: string, deviceId: string) {
  const keys = generateUserKeys();
  const ref = { userId, serverName, deviceId };
  const store = new MemoryKeyStore();
  const cert = {
    ...ref,
    dskPub: publicKeyFromJwk(await store.generateSigningKey()),
    securityLevel: store.securityLevel(),
    createdAt: 1,
  };
  const pin = { ...ref, trust: 'pinned' as const, umkPub: keys.umk.publicKey };
  const author = {
    cert,
    certSig: signObject(deviceCertCodec, cert, keys.umk.secretKey),
    author: pin,
  };
  const binding = { ...ref, uekPub: keys.uek.publicKey };
  const recipient = {
    ...pin,
    binding,
    bindingSig: signObject(uekBindingCodec, binding, keys.umk.secretKey),
  };
  return { keys, ref, store, pin, author, recipient };
}

function relay(bytes: Uint8Array): Uint8Array {
  return Uint8Array.from(bytes);
}

it('runs SAS across an opaque relay and cross-signs after matching the SAS', async () => {
  const a = await party('u_alice', 'a.example', '01890a5d-ac96-774b-bcce-b302099a8051');
  const b = await party('u_bob', 'b.example', '01890a5d-ac96-774b-bcce-b302099a8052');
  const ekA = generateSasKeyPair();
  const ekB = generateSasKeyPair();
  async function send(sender: typeof a, recipient: typeof b, message: InboxMessage) {
    const bytes = relay(
      await sealInboxMessage(
        message,
        sender.author,
        recipient.ref,
        recipient.recipient,
        sender.store,
      ),
    );
    const { type, step, transactionId } = message;
    return openInboxMessage(
      bytes,
      {
        type,
        step,
        fromDeviceId: sender.ref.deviceId,
        ...(step === 'commitment' ? {} : { transactionId }),
      } as InboxExpectation,
      recipient.ref,
      recipient.keys.uek.secretKey,
      async () => sender.author,
    );
  }
  const commitment = await send(a, b, {
    type: 'sas',
    step: 'commitment',
    transactionId: tx,
    body: sasCommitment(tx, ekA.publicKey),
  });
  const epkB = await send(b, a, {
    type: 'sas',
    step: 'epk_b',
    transactionId: commitment.transactionId,
    body: ekB.publicKey,
  });
  const epkA = await send(a, b, {
    type: 'sas',
    step: 'epk_a',
    transactionId: epkB.transactionId,
    body: ekA.publicKey,
  });
  const context = { transactionId: tx, a: a.pin, b: b.pin };
  const sasA = deriveSas({
    ...context,
    ownSecret: ekA.secretKey,
    epkA: ekA.publicKey,
    epkB: epkB.body,
  });
  const sasB = deriveSas({
    ...context,
    ownSecret: ekB.secretKey,
    epkA: epkA.body,
    epkB: ekB.publicKey,
    commitment: commitment.body,
  });
  expect(sasEmoji(sasA)).toEqual(sasEmoji(sasB));
  const { crossSign, signature } = crossSignVerified(b.pin, a.keys.umk.secretKey);
  expect(verifyObject(crossSignCodec, crossSign, signature, a.keys.umk.publicKey)).toEqual({
    ok: true,
  });
});

it('links a new device over the relay, transfers user keys and returns a signed certificate', async () => {
  const old = await party('u_alice', 'a.example', '01890a5d-ac96-774b-bcce-b302099a8051');
  const offer = createLinkOffer(old.ref.serverName, old.ref.userId);
  const first = sealFirstLink(
    decodeLinkQr(encodeLinkQr(offer.qr)),
    old.ref,
    encodeUserSecrets(old.keys),
  );
  const fresh = openFirstLink(relay(first.bytes), offer);
  const restored = decodeUserSecrets(fresh.body);
  expect(restored).toEqual(old.keys);
  const store = new MemoryKeyStore();
  const dskPub = publicKeyFromJwk(await store.generateSigningKey());
  const cert = {
    ...old.author.cert,
    deviceId: '01890a5d-ac96-774b-bcce-b302099a8052',
    dskPub: openLinkMessage(first.channel, relay(sealLinkMessage(fresh.channel, dskPub))),
  };
  const signature = signObject(deviceCertCodec, cert, old.keys.umk.secretKey);
  const returned = openLinkMessage(
    fresh.channel,
    relay(sealLinkMessage(first.channel, lp(deviceCertCodec.encode(cert), signature))),
  );
  const [encodedCert, certSig] = decodeFields(returned, 2);
  const localCert = {
    ...old.ref,
    deviceId: '01890a5d-ac96-774b-bcce-b302099a8052',
    dskPub,
    securityLevel: store.securityLevel(),
    createdAt: 1,
  };
  expect(encodedCert).toEqual(deviceCertCodec.encode(localCert));
  expect(verifyObject(deviceCertCodec, localCert, certSig!, restored.umk.publicKey)).toEqual({
    ok: true,
  });
});
