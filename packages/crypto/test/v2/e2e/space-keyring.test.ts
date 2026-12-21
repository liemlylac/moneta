import { expect, it } from 'vitest';
import { publicKeyFromJwk } from '../../../src/v2/device-keystore.js';
import { deviceCertCodec, generateUserKeys, signObject } from '../../../src/v2/identity.js';
import { uekBindingCodec, type UserRef } from '../../../src/v2/identity.js';
import * as K from '../../../src/v2/keyring.js';
import * as W from '../../../src/v2/keyring-writer.js';
import * as R from '../../../src/v2/records.js';
import { MemoryKeyStore } from '../../../src/v2/testing/memory-keystore.js';

const SPACE = '01890a5d-ac96-774b-bcce-b30200000e01';
async function enrol(name: string, n: number) {
  const user: UserRef = { userId: `u_${name}`, serverName: 'a.example' };
  const { uek, umk } = generateUserKeys();
  const store = new MemoryKeyStore();
  const deviceId = `01890a5d-ac96-774b-bcce-b3020000000${String(n)}`;
  const dskPub = publicKeyFromJwk(await store.generateSigningKey());
  const cert = { ...user, deviceId, dskPub, securityLevel: 'software' as const, createdAt: 1 };
  const uekPub = uek.publicKey;
  const uekBindingSig = signObject(uekBindingCodec, { ...user, uekPub }, umk.secretKey);
  const recipient = { ...user, uekPub, uekBindingSig, umkPub: umk.publicKey, trust: 'pinned' };
  const author = { ...user, umkPub: umk.publicKey, trust: 'pinned' as const };
  const ctx = { cert, certSig: signObject(deviceCertCodec, cert, umk.secretKey), author };
  const w = { store, deviceId, user };
  return { user, uek, ctx, recipient: recipient as K.BundleRecipient, w };
}
type Person = Awaited<ReturnType<typeof enrol>>;
const people = await Promise.all(['alice', 'bob', 'carol'].map(enrol));
const [alice, bob, carol] = people as [Person, Person, Person];

const open = (rec: R.RecordEnvelope, by: Person, keys: Uint8Array[]) => {
  const reading = R.verifyRecord(rec, { ...by.ctx, canWrite: () => true, keys });
  return reading.status === 'verified' ? reading.inner.payload : reading.status;
};
// What a member takes from an epoch record: its own bundle, opened with its UEK.
const bundleOf = (b: W.BuiltTransition, p: Person) => {
  const payload = open(b.records.at(-1) as R.RecordEnvelope, alice, [K.kPub(SPACE)]);
  const { sealed } = K.parseKeyringPayload(payload, 'k_pub') as K.EpochPayload;
  const entry = sealed.find((s) => s.userId === p.user.userId);
  return entry && K.openBundle(p.uek.secretKey, SPACE, b.epoch, p.user, entry);
};
const view = (b: W.BuiltTransition): W.KeyringView => {
  const parent = R.chainLinkOf(b.records.at(-1) as R.RecordEnvelope);
  const recipients = people.map((p) => p.recipient);
  return { spaceId: SPACE, seen: {}, recipients, ...b, parent };
};
const write = (p: Person, n: number, devSeq: number, prevHash: Uint8Array, ek: Uint8Array) => {
  const recordId = `01890a5d-ac96-774b-bcce-b30200000f0${String(n)}`;
  const header = { spaceId: SPACE, recordId, epoch: 2, schemaVersion: 1, version: 1, devSeq };
  const inner = { payload: { n }, deleted: false, seen: {}, keyringHead: null };
  return R.encryptRecord(
    { ...header, authorDeviceId: p.w.deviceId, prevHash },
    inner,
    ek,
    p.w.store,
  );
};

it('Alice creates a wallet, adds Bob (all) and Carol (from-join), then removes Bob', async () => {
  const start = { devSeq: 0, prevHash: R.GENESIS_PREV_HASH };
  const g = await W.buildGenesis(
    alice.w,
    { spaceId: SPACE, counters: start, seen: {} },
    alice.recipient,
  );
  const add = (p: Person, history: W.Add['history']): W.Add => ({
    ...p.user,
    role: 'member',
    history,
  });
  const adds = [add(bob, 'all'), add(carol, 'from-join')];
  const t1 = await W.buildTransition(alice.w, view(g), { adds });
  const bobKeys = bundleOf(t1, bob) as K.Bundle;
  expect([bobKeys, bundleOf(t1, carol)]).toEqual([{ ek: t1.ek, hk: t1.hk }, { ek: t1.ek }]);

  const t2 = await W.buildTransition(alice.w, view(t1), { removes: [bob.user] });
  const carolKeys = bundleOf(t2, carol) as K.Bundle;
  expect([bundleOf(t2, bob), carolKeys]).toEqual([undefined, { ek: t2.ek }]);

  const fromAlice = await write(alice, 1, t2.counters.devSeq + 1, t2.counters.prevHash, t2.ek);
  const fromCarol = await write(carol, 2, 1, R.GENESIS_PREV_HASH, carolKeys.ek);
  expect(open(fromAlice, alice, [carolKeys.ek])).toEqual({ n: 1 });
  expect(open(fromCarol, carol, [t2.ek])).toEqual({ n: 2 });

  const bobHeld = [bobKeys.ek, bobKeys.hk ?? bobKeys.ek];
  const epoch2: [R.RecordEnvelope, Person][] = [
    [t2.records[0] as R.RecordEnvelope, alice],
    [fromAlice, alice],
    [fromCarol, carol],
  ];
  for (const [rec, by] of epoch2) expect(() => open(rec, by, bobHeld)).toThrow('bad_ciphertext');
});
