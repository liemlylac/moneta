import { expect, it } from 'vitest';
import { seal } from '../src/aead.js';
import { publicKeyFromJwk } from '../src/device-keystore.js';
import { pad, text } from '../src/encoding.js';
import { deviceCertCodec, generateUserKeys, signObject, uekBindingCodec } from '../src/identity.js';
import { replayKeyring, type HeldRow } from '../src/keyring-replay.js';
import { buildGenesis, buildTransition, buildWithdrawal } from '../src/keyring-writer.js';
import {
  chainLinkOf,
  encryptRecord,
  GENESIS_PREV_HASH,
  recordAad,
  RECORD_FORMAT,
  RecordError,
  recordSigningInput,
  verifyRecord,
  type RecordHeader,
  type RecordInner,
} from '../src/records.js';
import { MemoryKeyStore } from '../src/testing/memory-keystore.js';

async function member(userId: string, deviceId: string) {
  const user = { userId, serverName: 'example.com' };
  const { umk, uek } = generateUserKeys();
  const store = new MemoryKeyStore();
  const cert = {
    ...user,
    deviceId,
    dskPub: publicKeyFromJwk(await store.generateSigningKey()),
    securityLevel: store.securityLevel(),
    createdAt: 1,
  };
  const trust = 'pinned' as const;
  const identity = { umkPub: umk.publicKey, trust };
  const ctx = {
    cert,
    certSig: signObject(deviceCertCodec, cert, umk.secretKey),
    author: { ...user, ...identity },
  };
  const binding = { ...user, uekPub: uek.publicKey };
  const recipient = {
    ...binding,
    ...identity,
    uekBindingSig: signObject(uekBindingCodec, binding, umk.secretKey),
  };
  return { user, uek, ctx, recipient, writer: { user, deviceId, store } };
}

const spaceId = '01890a5d-ac96-774b-bcce-b30200000001';
const alice = await member('u_alice', '01890a5d-ac96-774b-bcce-b30200000002');
const space = { spaceId, counters: { devSeq: 0, prevHash: GENESIS_PREV_HASH }, seen: {} };
const genesis = await buildGenesis(alice.writer, space, alice.recipient);
const header: RecordHeader = {
  spaceId,
  recordId: '01890a5d-ac96-774b-bcce-b30200000003',
  epoch: 0,
  schemaVersion: 1,
  authorDeviceId: alice.writer.deviceId,
  version: 1,
  devSeq: 1,
  prevHash: GENESIS_PREV_HASH,
};
const key = genesis.ek;
const ctx = { ...alice.ctx, keys: [key], canWrite: () => true };
const inner = { seen: {}, keyringHead: null };

async function signInner(header: RecordHeader, inner: RecordInner) {
  const aad = recordAad(header);
  const { nonce, ciphertext } = seal(key, pad(text(JSON.stringify(inner))), aad);
  const signature = await alice.writer.store.sign(
    recordSigningInput(RECORD_FORMAT, aad, nonce, ciphertext),
  );
  return { ...header, format: RECORD_FORMAT, nonce, ciphertext, signature };
}

const valid = [
  { deleted: true, payload: null },
  { deleted: false, payload: { value: null } },
];
const invalid = [
  { deleted: true, payload: { value: 1 } },
  { deleted: false, payload: null },
];

it.each(valid)('round-trips a valid inner with deleted=$deleted', async (fields) => {
  const expected = { ...inner, ...fields };
  const record = await encryptRecord(header, expected, key, alice.writer.store);
  expect(verifyRecord(record, ctx)).toEqual({ status: 'verified', inner: expected, keyIndex: 0 });
});

it.each(invalid)('rejects writing an invalid inner with deleted=$deleted', async (fields) => {
  await expect(
    encryptRecord(header, { ...inner, ...fields }, key, alice.writer.store),
  ).rejects.toMatchObject({ code: 'bad_payload' });
});

it.each(invalid)('rejects reading a signed invalid inner with deleted=$deleted', async (fields) => {
  const record = await signInner(header, { ...inner, ...fields });
  expect(() => verifyRecord(record, ctx)).toThrow(new RecordError('bad_payload'));
});

it('keeps a transition incomplete when its stub has a signed withdrawal carrying a payload', async () => {
  const bob = await member('u_bob', '01890a5d-ac96-774b-bcce-b30200000004');
  const parent = genesis.records.at(-1);
  if (!parent) throw new Error('missing genesis epoch');
  const view = {
    ...space,
    counters: genesis.counters,
    state: genesis.state,
    parent: chainLinkOf(parent),
    ek: key,
    recipients: [alice.recipient, bob.recipient],
  };
  const transition = await buildTransition(alice.writer, view, {
    adds: [{ ...bob.user, role: 'member', history: 'all' }],
  });
  const [add, list, epoch] = transition.records;
  if (!add || !list || !epoch) throw new Error('missing admission records');
  const withdrawal = await buildWithdrawal(
    alice.writer,
    { ...view, counters: transition.counters },
    add,
  );
  const [record] = withdrawal.records;
  if (!record) throw new Error('missing withdrawal record');
  const reading = verifyRecord(record, ctx);
  if (reading.status !== 'verified') throw new Error('withdrawal did not open');
  const malformed = await signInner(record, { ...reading.inner, payload: { value: 1 } });

  const rows = (records: HeldRow['record'][]): HeldRow[] =>
    records.map((record) => ({ seq: record.devSeq, record, ctx: alice.ctx }));
  const entries = [
    ...rows(genesis.records),
    { seq: add.devSeq, stub: chainLinkOf(add), author: alice.user },
    ...rows([list, epoch]),
  ];
  const replay = (withdrawal: HeldRow['record']) =>
    replayKeyring({
      spaceId,
      entries: [...entries, ...rows([withdrawal])],
      self: alice.user,
      ownDevices: new Set([alice.writer.deviceId]),
      uekSecret: alice.uek.secretKey,
      isRevokedAbove: () => false,
      fullResync: true,
    });

  expect(replay(record).records.get(`${epoch.recordId}/1`)?.state).toBe('superseded');
  const result = replay(malformed);
  expect(result.chain.map(({ state }) => state.epoch)).toEqual([0]);
  expect(result.records.get(`${epoch.recordId}/1`)).toEqual({
    state: 'pending',
    reason: 'incomplete',
  });
  expect(result.records.get(`${add.recordId}/2`)).toEqual({
    state: 'invalid',
    reason: 'bad_payload',
  });
  expect(result.warnings).toContainEqual({
    code: 'W5',
    deviceIds: [alice.writer.deviceId],
    recordIds: [epoch.recordId],
  });
});
