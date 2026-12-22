import * as C from '@moneta/crypto';
import { TransactionPayload, uuidv7 } from '@moneta/schema';

// docs/client-verification.md § Hostile-server tests; ordinals are the table's row order.
export const ATTACKS = {
  'Flip a byte in ciphertext, nonce or AAD': 1,
  "Swap two records' ciphertexts": 2,
  'Replay an old version of a record': 3,
  'Drop a record from the middle of a device': 4,
  'Hide or stub an `epoch` / `remove`': 5,
  'Serve a key directory without a revocation': 6,
  "Replace a contact's UMK": 7,
  'Add a user to `spaces/*/members` only': 8,
  'Inject a record from an unknown device': 9,
  'Reorder `seq` of non-competing records': 10,
  'Return the same `dev_seq` twice, differing': 11,
  'Change the server key': 12,
  "`membership` not from its `epoch`'s device": 13,
  "Serve a non-admin's `add` or `key_share`": 14,
  'Withhold or stub one transition record': 15,
  'Member names a bogus `keyringHead`': 16,
  'Revoked device names a withheld `epoch`': 17,
  'Serve a lower-`seq` competitor late': 18,
  'Pick the winner by assigning `seq`': 19,
  'Serve a second `epoch = 0` record': 20,
  'Serve a fake genesis first to a new device': 21,
  'Refuse every push at the applied epoch': 22,
  'Stub an honest push as refused': 23,
  'Serve an accepted new record only as stub': 24,
  'Serve the LWW winner as stub, loser as row': 25,
  'Record naming a pending transition': 26,
  'Tell an author "refused", serve rows to C': 27,
  'Stub an honest LWW loser or old version': 28,
  "Admin rival below a joiner's admission": 29,
  'Admin `epoch` on a skipped competitor': 30,
  'Invalid lowest-`seq` tip naming one admin': 31,
  'Record naming a skipped branch': 32,
  "Serve W20 author's checkpoint, withdrawal": 33,
  'Non-admin transition missing a `dev_seq`': 34,
  "Server changes a record's `format`": 35,
} as const;
export type Attack = keyof typeof ATTACKS;

export async function createActor(name: string) {
  const user = { userId: `u_${name}`, serverName: 'a.example' };
  const { umk, uek } = C.generateUserKeys();
  const store = new C.MemoryKeyStore();
  const dskPub = C.publicKeyFromJwk(await store.generateSigningKey());
  const deviceId = uuidv7();
  const cert: C.DeviceCert = { ...user, deviceId, dskPub, securityLevel: 'software', createdAt: 1 };
  const certSig = C.signObject(C.deviceCertCodec, cert, umk.secretKey);
  const uekPub = uek.publicKey;
  const uekBindingSig = C.signObject(C.uekBindingCodec, { ...user, uekPub }, umk.secretKey);
  const trusted = { ...user, umkPub: umk.publicKey, trust: 'pinned' as const };
  const recipient: C.BundleRecipient = { ...trusted, uekPub, uekBindingSig };
  return { writer: { store, deviceId, user }, cert, certSig, author: trusted, recipient };
}

// Alice's genesis, her transition adding Bob, then two versions of one transaction.
export async function createSpaceFixture() {
  const [alice, bob] = [await createActor('alice'), await createActor('bob')];
  const spaceId = uuidv7();
  const start = { devSeq: 0, prevHash: C.GENESIS_PREV_HASH };
  const space = { spaceId, counters: start, seen: {} };
  const genesis = await C.buildGenesis(alice.writer, space, alice.recipient);
  const parent = C.chainLinkOf(genesis.records.at(-1)!);
  const view = { ...space, counters: genesis.counters, state: genesis.state, parent };
  const recipients = [alice.recipient, bob.recipient];
  const add = { ...bob.writer.user, role: 'member', history: 'all' } as const;
  const sealedView = { ...view, ek: genesis.ek, recipients };
  const transition = await C.buildTransition(alice.writer, sealedView, { adds: [add] });

  const keyringHead = C.keyringHeadOf(C.chainLinkOf(transition.records.at(-1)!));
  const recordId = uuidv7();
  let { devSeq, prevHash } = transition.counters;
  const write = async (version: number, amount: number) => {
    const at = { spaceId, recordId, epoch: transition.epoch, schemaVersion: 1, version };
    const header = { ...at, authorDeviceId: alice.writer.deviceId, devSeq: ++devSeq, prevHash };
    const fields = { kind: 'transaction', amount, currency: 'VND', occurredAt: 1 };
    const payload = TransactionPayload.parse(fields);
    const inner = { payload, deleted: false, seen: {}, keyringHead };
    const record = await C.encryptRecord(header, inner, transition.ek, alice.writer.store);
    prevHash = C.recordHash(record, record.nonce, C.stubOf(record).ciphertextHash);
    return record;
  };
  const old = await write(1, 1000);
  const row = await write(2, 2000);
  return { alice, bob, spaceId, genesis, transition, row, stub: C.stubOf(old), old };
}
