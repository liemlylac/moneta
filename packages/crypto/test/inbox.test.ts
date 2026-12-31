import { describe, expect, it } from 'vitest';
import { concatBytes } from '@noble/hashes/utils.js';
import { lp, text } from '../src/encoding.js';
import {
  createLinkOffer,
  deviceCertCodec,
  generateUserKeys,
  MemoryKeyStore,
  openBase,
  openFirstLink,
  openInboxMessage,
  openLinkMessage,
  publicKeyFromJwk,
  sealBase,
  sealFirstLink,
  sealInboxMessage,
  sealLinkMessage,
  signObject,
  uekBindingCodec,
  verifyEs256,
  type AuthorContext,
  type InboxMessage,
  type InboxRecipient,
  type InboxStep,
} from '../src/index.js';
import { decodeFields } from '../src/recovery.js';

const tx = '01890a5d-ac96-774b-bcce-b302099a8057';
const from = {
  userId: 'u_alice',
  serverName: 'a.example',
  deviceId: '01890a5d-ac96-774b-bcce-b302099a8051',
};
const to = {
  userId: 'u_bob',
  serverName: 'b.example',
  deviceId: '01890a5d-ac96-774b-bcce-b302099a8052',
};
const store = new MemoryKeyStore();
const a = generateUserKeys();
const b = generateUserKeys();
const cert = {
  ...from,
  createdAt: 1,
  securityLevel: store.securityLevel(),
  dskPub: publicKeyFromJwk(await store.generateSigningKey()),
};
const author: AuthorContext = {
  cert,
  certSig: signObject(deviceCertCodec, cert, a.umk.secretKey),
  author: { ...from, umkPub: a.umk.publicKey, trust: 'pinned' },
};
const binding = { ...to, uekPub: b.uek.publicKey };
const recipient: InboxRecipient = {
  ...to,
  binding,
  bindingSig: signObject(uekBindingCodec, binding, b.umk.secretKey),
  umkPub: b.umk.publicKey,
  trust: 'verified',
};
const steps: InboxStep[] = [
  { type: 'sas', step: 'commitment' },
  { type: 'sas', step: 'epk_b' },
  { type: 'sas', step: 'epk_a' },
  { type: 'verify', step: 'secret' },
];
const msg: InboxMessage = {
  type: 'sas',
  step: 'commitment',
  transactionId: tx,
  body: new Uint8Array(32).fill(42),
};
const expected = {
  type: 'sas',
  step: 'commitment',
  fromDeviceId: from.deviceId,
  sender: from,
  transactionId: tx,
} as const;
const seal = () => sealInboxMessage(msg, author, to, recipient, store);
const resolve = async () => author;
const open = (bytes: Uint8Array) => openInboxMessage(bytes, expected, to, b.uek.secretKey, resolve);
const flip = (bytes: Uint8Array, offset: number) => {
  const changed = bytes.slice();
  changed[offset] = changed[offset]! ^ 1;
  return changed;
};
const ref = (device: typeof from) =>
  lp(text(device.userId), text(device.serverName), text(device.deviceId));
const info = lp(text('moneta:inbox-seal:v2'), text('sas'), ref(to));
const empty = new Uint8Array();

describe('signed inbox envelopes', () => {
  it.each(steps)('round trips $type $step', async (step) => {
    const message = {
      ...step,
      transactionId: tx,
      body: new Uint8Array(step.type === 'sas' ? 32 : 16).fill(7),
    };
    const bytes = await sealInboxMessage(message, author, to, recipient, store);
    expect(bytes[0]).toBe(1);
    expect(
      await openInboxMessage(
        bytes,
        { ...step, fromDeviceId: from.deviceId, transactionId: tx },
        to,
        b.uek.secretKey,
        resolve,
      ),
    ).toEqual({ ...message, sender: from });
  });

  it('matches the specified bytes and verifies the signature independently', async () => {
    const bytes = await seal();
    const plain = openBase(b.uek.secretKey, info, empty, bytes.slice(1, 33), bytes.slice(33));
    const signature = decodeFields(plain, 5)[4]!;
    expect(plain).toEqual(lp(ref(from), text(tx), text('commitment'), msg.body, signature));
    expect(
      verifyEs256(
        cert.dskPub,
        lp(
          text('moneta:inbox-sign:v2'),
          text('sas'),
          ref(from),
          ref(to),
          text(tx),
          text('commitment'),
          msg.body,
        ),
        signature,
      ),
    ).toBe(true);
  });

  it('rejects altered address, type, transaction and step', async () => {
    const bytes = await seal();
    for (const change of [
      { fromDeviceId: to.deviceId },
      { sender: to },
      { transactionId: to.deviceId },
      { step: 'epk_a' as const },
    ])
      await expect(
        openInboxMessage(bytes, { ...expected, ...change }, to, b.uek.secretKey, resolve),
      ).rejects.toMatchObject({ code: 'bad_binding' });
    await expect(
      openInboxMessage(
        bytes,
        { ...expected, type: 'verify', step: 'secret' },
        to,
        b.uek.secretKey,
        resolve,
      ),
    ).rejects.toMatchObject({ code: 'bad_ciphertext' });
    await expect(
      openInboxMessage(
        bytes,
        expected,
        { ...to, deviceId: from.deviceId },
        b.uek.secretKey,
        resolve,
      ),
    ).rejects.toMatchObject({ code: 'bad_ciphertext' });
    await expect(
      openInboxMessage(bytes, expected, to, a.uek.secretKey, resolve),
    ).rejects.toMatchObject({ code: 'bad_ciphertext' });
  });

  it('rejects every single-byte corruption', async () => {
    const bytes = await seal();
    await expect(open(flip(bytes, 0))).rejects.toMatchObject({ code: 'bad_version' });
    for (let i = 1; i < bytes.length; i++)
      await expect(open(flip(bytes, i))).rejects.toMatchObject({ code: 'bad_ciphertext' });
  });

  it('rejects uncertified, untrusted and revoked senders', async () => {
    const bytes = await seal();
    for (const [ctx, code] of [
      [undefined, 'bad_device_cert'],
      [{ ...author, certSig: flip(author.certSig, 0) }, 'bad_device_cert'],
      [
        { ...author, author: { ...author.author, trust: 'untrusted' as const } },
        'untrusted_author',
      ],
      [
        {
          ...author,
          revocation: {
            user: from,
            devices: new Map([[from.deviceId, { reason: 'retired' as const, cutoffs: new Map() }]]),
          },
        },
        'revoked_device',
      ],
    ] as const)
      await expect(
        openInboxMessage(bytes, expected, to, b.uek.secretKey, async () => ctx),
      ).rejects.toMatchObject({ code });
  });

  it('rejects a genuine certificate or revocation list of someone else', async () => {
    const bytes = await seal();
    const certified = (change: Partial<typeof cert>) => {
      const other = { ...cert, ...change };
      return {
        ...author,
        cert: other,
        certSig: signObject(deviceCertCodec, other, a.umk.secretKey),
      };
    };
    for (const [ctx, code] of [
      [{ ...author, author: { ...author.author, userId: to.userId } }, 'bad_device_cert'],
      [certified({ userId: to.userId }), 'bad_device_cert'],
      [certified({ deviceId: to.deviceId }), 'bad_device_cert'],
      [{ ...author, revocation: { user: to, devices: new Map() } }, 'revoked_device'],
    ] as const)
      await expect(
        openInboxMessage(bytes, expected, to, b.uek.secretKey, async () => ctx),
      ).rejects.toMatchObject({ code });
  });

  it('lets only a commitment introduce a transaction', async () => {
    const { transactionId: _, ...unknown } = expected;
    expect(
      await openInboxMessage(await seal(), unknown, to, b.uek.secretKey, resolve),
    ).toMatchObject({ transactionId: tx });
    const later = await sealInboxMessage({ ...msg, step: 'epk_b' }, author, to, recipient, store);
    await expect(
      openInboxMessage(later, { ...unknown, step: 'epk_b' }, to, b.uek.secretKey, resolve),
    ).rejects.toMatchObject({ code: 'bad_binding' });
  });

  it('rejects valid certificates and revocations belonging to another identity', async () => {
    const bytes = await seal();
    const sameUserOtherDevice = {
      ...cert,
      deviceId: '01890a5d-ac96-774b-bcce-b302099a8053',
    };
    const otherUser = { userId: 'u_carol', serverName: 'c.example' };
    const anotherUsersCert = { ...cert, ...otherUser };
    const otherUmk = generateUserKeys().umk;
    const validContexts: AuthorContext[] = [
      {
        ...author,
        cert: sameUserOtherDevice,
        certSig: signObject(deviceCertCodec, sameUserOtherDevice, a.umk.secretKey),
      },
      {
        ...author,
        author: { ...author.author, ...otherUser, umkPub: otherUmk.publicKey },
        certSig: signObject(deviceCertCodec, cert, otherUmk.secretKey),
      },
      {
        ...author,
        cert: anotherUsersCert,
        certSig: signObject(deviceCertCodec, anotherUsersCert, a.umk.secretKey),
      },
    ];
    for (const ctx of validContexts) {
      await expect(
        openInboxMessage(bytes, expected, to, b.uek.secretKey, async () => ctx),
      ).rejects.toMatchObject({ code: 'bad_device_cert' });
    }

    await expect(
      openInboxMessage(bytes, expected, to, b.uek.secretKey, async () => ({
        ...author,
        revocation: {
          user: otherUser,
          devices: new Map(),
        },
      })),
    ).rejects.toMatchObject({ code: 'revoked_device' });
  });

  it('requires a transaction for non-commitment SAS and verify steps', async () => {
    const cases = [
      { type: 'sas' as const, step: 'epk_b' as const, body: new Uint8Array(32) },
      { type: 'verify' as const, step: 'secret' as const, body: new Uint8Array(16) },
    ];
    for (const message of cases) {
      const bytes = await sealInboxMessage(
        { ...message, transactionId: tx },
        author,
        to,
        recipient,
        store,
      );
      await expect(
        openInboxMessage(
          bytes,
          { ...message, fromDeviceId: from.deviceId },
          to,
          b.uek.secretKey,
          resolve,
        ),
      ).rejects.toMatchObject({ code: 'bad_binding' });
    }
  });

  it('checks the UEK binding against the trusted recipient before sealing', async () => {
    const foreign = { ...binding, userId: from.userId };
    const signedBinding = {
      binding: foreign,
      bindingSig: signObject(uekBindingCodec, foreign, b.umk.secretKey),
    };
    for (const change of [
      { bindingSig: flip(recipient.bindingSig, 0) },
      { trust: 'untrusted' as const },
      { binding: { ...binding, uekPub: a.uek.publicKey } },
      { userId: from.userId },
      signedBinding,
    ])
      await expect(
        sealInboxMessage(msg, author, to, { ...recipient, ...change }, store),
      ).rejects.toMatchObject({ code: 'bad_uek' });
    await expect(
      sealInboxMessage(msg, author, to, recipient, new MemoryKeyStore()),
    ).rejects.toMatchObject({ code: 'bad_signature' });
  });

  it('rejects a valid UEK binding signed for another user', async () => {
    const otherBinding = { ...binding, userId: 'u_carol', serverName: 'c.example' };
    await expect(
      sealInboxMessage(
        msg,
        author,
        to,
        {
          ...recipient,
          binding: otherBinding,
          bindingSig: signObject(uekBindingCodec, otherBinding, b.umk.secretKey),
        },
        store,
      ),
    ).rejects.toMatchObject({ code: 'bad_uek' });
  });

  it('rejects HPKE plaintext with invalid signature or framing', async () => {
    const bytes = await seal();
    const plain = openBase(b.uek.secretKey, info, empty, bytes.slice(1, 33), bytes.slice(33));
    const wrap = (body: Uint8Array) => {
      const { enc, ciphertext } = sealBase(b.uek.publicKey, info, empty, body);
      return concatBytes(Uint8Array.of(1), enc, ciphertext);
    };
    await expect(open(wrap(flip(plain, plain.length - 1)))).rejects.toMatchObject({
      code: 'bad_signature',
    });
    await expect(open(wrap(plain.slice(0, -1)))).rejects.toMatchObject({ code: 'malformed' });
    await expect(
      sealInboxMessage({ ...msg, body: empty }, author, to, recipient, store),
    ).rejects.toMatchObject({ code: 'malformed' });
    for (const length of [31, 33])
      await expect(
        sealInboxMessage({ ...msg, body: new Uint8Array(length) }, author, to, recipient, store),
      ).rejects.toMatchObject({ code: 'malformed' });
    for (const length of [15, 17])
      await expect(
        sealInboxMessage(
          { type: 'verify', step: 'secret', transactionId: tx, body: new Uint8Array(length) },
          author,
          to,
          recipient,
          store,
        ),
      ).rejects.toMatchObject({ code: 'malformed' });
  });
});

it('links both directions, rejects malformed and replayed messages without advancing receive state', () => {
  const offer = createLinkOffer(from.serverName, from.userId);
  expect(() => sealFirstLink(offer.qr, to, msg.body)).toThrow(
    expect.objectContaining({ code: 'bad_binding' }),
  );
  const first = sealFirstLink(offer.qr, from, msg.body);
  expect(first.bytes[0]).toBe(1);
  expect(() => openFirstLink(flip(first.bytes, 0), offer)).toThrow(
    expect.objectContaining({ code: 'bad_version' }),
  );
  for (let i = 1; i < first.bytes.length; i++)
    expect(() => openFirstLink(flip(first.bytes, i), offer)).toThrow(
      expect.objectContaining({ code: 'bad_ciphertext' }),
    );
  const received = openFirstLink(first.bytes, offer);
  expect(received.body).toEqual(msg.body);
  const reply = sealLinkMessage(received.channel, msg.body);
  expect(() => openLinkMessage(first.channel, flip(reply, 0))).toThrow(
    expect.objectContaining({ code: 'bad_version' }),
  );
  expect(() => openLinkMessage(first.channel, flip(reply, reply.length - 1))).toThrow(
    expect.objectContaining({ code: 'bad_ciphertext' }),
  );
  expect(openLinkMessage(first.channel, reply)).toEqual(msg.body);
  expect(() => openLinkMessage(first.channel, reply)).toThrow(
    expect.objectContaining({ code: 'bad_ciphertext' }),
  );
  expect(openLinkMessage(received.channel, sealLinkMessage(first.channel, msg.body))).toEqual(
    msg.body,
  );
});
