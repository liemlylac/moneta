import {
  crossSignCodec,
  generateUserKeys,
  signObject,
  uekBindingCodec,
  type RecordEnvelope,
} from '@moneta/crypto';
import { expect, it } from 'vitest';
import { MemoryTrustStore } from '../src/local/trust-store.js';
import { ingestPersonal, mergeDirectory, type PersonalRecord } from '../src/sync/directory.js';

const uuid = (n: number) => `01890a5d-ac96-774b-bcce-b302099a${String(n).padStart(4, '0')}`;
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64url');
const me = { userId: 'u_me', serverName: 'a.example' };
const bob = { ...me, userId: 'u_bob' };
const own = generateUserKeys();
const old = generateUserKeys();
const next = generateUserKeys();
const subject = { ...bob, umkPub: next.umk.publicKey };
const binding = { ...bob, uekPub: next.uek.publicKey };
const answer = {
  ...bob,
  umkPub: b64(subject.umkPub),
  devices: [],
  rotations: [],
  revocations: [],
  uekBinding: {
    object: { ...bob, uekPub: b64(binding.uekPub) },
    signature: b64(signObject(uekBindingCodec, binding, next.umk.secretKey)),
  },
};

async function setup() {
  let store = new MemoryTrustStore();
  const ownPin = { ...me, umkPub: own.umk.publicKey };
  await store.pin('own', ownPin);
  const payloads: unknown[] = [];
  const record = (
    payload: unknown,
    id: number,
    version = 1,
    author = 2,
    space = 90,
  ): PersonalRecord => {
    const devSeq = payloads.push(payload);
    return {
      payload,
      copy: {
        spaceId: uuid(space),
        recordId: uuid(id),
        authorDeviceId: uuid(author),
        epoch: 0,
        schemaVersion: 1,
        format: 1,
        version,
        devSeq,
        prevHash: new Uint8Array(32),
        nonce: new Uint8Array(24),
        ciphertext: new Uint8Array(16),
        signature: new Uint8Array(64).fill(devSeq),
      },
    };
  };
  let revoked = false;
  const openEvidence = async (copy: RecordEnvelope) =>
    revoked && copy.authorDeviceId === uuid(1) ? undefined : payloads[copy.devSeq - 1];
  const ingest = (...records: PersonalRecord[]) => ingestPersonal(store, me, records, openEvidence);
  const contact = {
    kind: 'contact',
    ...bob,
    umkPub: b64(old.umk.publicKey),
    verified: false,
    pinnedAt: 1,
  };
  const first = record(contact, 10, 2);
  const deletion = record(null, 10, 3, 1);
  const verify = async () => {
    await ingest(
      record({ ...contact, umkPub: answer.umkPub }, 11),
      record(
        {
          kind: 'cross_sign',
          object: { ...bob, umkPub: answer.umkPub },
          signature: b64(signObject(crossSignCodec, subject, own.umk.secretKey)),
        },
        12,
      ),
    );
    await store.repin('contact', old.umk.publicKey, subject);
  };
  const restart = async () => {
    const saved = await store.signed();
    const pin = await store.getPin('contact', bob);
    store = new MemoryTrustStore();
    await store.pin('own', ownPin);
    if (pin) await store.pin('contact', pin);
    for (const copy of saved.evidence) await store.addEvidence(copy);
  };
  const merge = () =>
    mergeDirectory(store, { ownUser: me, heldCerts: [], openEvidence }, bob, answer);
  return {
    first,
    deletion,
    ingest,
    verify,
    restart,
    merge,
    record,
    revoke: () => {
      revoked = true;
    },
    saved: () => store.signed(),
    pin: () => store.getPin('contact', bob),
  };
}

const blocked = {
  recipient: undefined,
  warnings: [{ code: 'W1b', ...bob, reasons: ['unverified_key'] }],
};
const allowed = { recipient: binding, warnings: [] };

it.each([true, false])('orders the whole batch, deletion first = %s', async (reverse) => {
  const f = await setup();
  await f.ingest(...(reverse ? [f.deletion, f.first] : [f.first, f.deletion]));
  expect(await f.pin()).toEqual({ ...bob, umkPub: old.umk.publicKey });
  await f.verify();
  expect(await f.merge()).toMatchObject(allowed);
  await f.restart();
  expect(await f.merge()).toMatchObject(allowed);
});

it('keeps the old evidence and rechecks the deletion author after restart', async () => {
  const f = await setup();
  await f.ingest(f.first);
  await f.verify();
  expect(await f.merge()).toMatchObject(blocked);
  await f.restart();
  await f.ingest(f.deletion);
  expect(await f.merge()).toMatchObject(allowed);
  await f.restart();
  f.revoke();
  expect(await f.merge()).toMatchObject(blocked);
});

it.each([
  [1, 1, false],
  [2, 3, false],
  [2, 2, false],
  [2, 1, true],
])('orders deletion version %i author %i', async (version, author, wins) => {
  const f = await setup();
  await f.ingest(f.first);
  await f.ingest(f.record(null, 10, version, author));
  expect((await f.saved()).evidence).toHaveLength(2);
  await f.verify();
  expect(await f.merge()).toMatchObject(wins ? allowed : blocked);
});

it('ignores unrelated deletions and keeps cross-signatures', async () => {
  const f = await setup();
  await f.ingest(f.first);
  await f.verify();
  const before = await f.saved();
  await f.ingest(f.record(null, 12, 2), f.record(null, 13, 3), f.record(null, 10, 3, 1, 91));
  expect(await f.saved()).toEqual(before);
  await f.ingest(f.record(null, 11, 2));
  expect(await f.merge()).toMatchObject(blocked);
});
