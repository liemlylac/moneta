import { describe, expect, it, vi } from 'vitest';
import { publicKeyFromJwk } from '../../src/v2/device-keystore.js';
import { deviceCertCodec, generateUserKeys, signObject } from '../../src/v2/identity.js';
import { uekBindingCodec, type UserRef } from '../../src/v2/identity.js';
import * as K from '../../src/v2/keyring.js';
import * as W from '../../src/v2/keyring-writer.js';
import { chainLinkOf, checkChainLink, verifyRecord } from '../../src/v2/records.js';
import { GENESIS_PREV_HASH, type RecordEnvelope as Rec } from '../../src/v2/records.js';
import { MemoryKeyStore } from '../../src/v2/testing/memory-keystore.js';

const SPACE = '01890a5d-ac96-774b-bcce-b30200000a01';
const CHAT = '01890a5d-ac96-774b-bcce-b30200000a02';
const START: W.Counters = { devSeq: 0, prevHash: GENESIS_PREV_HASH };
async function person(name: string, n: number) {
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
type Person = Awaited<ReturnType<typeof person>>;
const people = await Promise.all('alice bob carol dave erin frank gina'.split(' ').map(person));
const [alice, bob, carol, dave] = people as [Person, Person, Person, Person];
const recipients = people.map((p) => p.recipient);

function read(rec: Rec | undefined, keys: Uint8Array[], by = alice) {
  const reading = verifyRecord(rec as Rec, { ...by.ctx, canWrite: () => true, keys });
  if (reading.status !== 'verified') throw new Error(reading.status);
  return reading;
}
const NONE: K.Covered = { roleChanges: [], keyShares: [] };
function asTransition(b: W.BuiltTransition, covered = NONE): K.Transition {
  const opened = b.records.map((header) => {
    const pub = K.kPub(header.spaceId);
    const { inner, keyIndex } = read(header, [b.ek, pub]);
    const payload = K.parseKeyringPayload(inner.payload, keyIndex === 0 ? 'ek' : 'k_pub');
    return { header, payload, key: keyIndex === 0 ? b.ek : pub, keyringHead: inner.keyringHead };
  });
  const epochRecord = opened.pop();
  return { author: alice.user, ek: b.ek, records: opened, epochRecord, covered } as K.Transition;
}
function expectChained(records: Rec[], from: W.Counters, to: W.Counters) {
  expect(records.map((r) => r.devSeq)).toEqual(records.map((_, i) => from.devSeq + 1 + i));
  expect(records[0]?.prevHash).toEqual(from.prevHash);
  for (const [i, r] of records.slice(1).entries())
    checkChainLink(chainLinkOf(records[i] as Rec), r);
  const last = records.at(-1) as Rec;
  checkChainLink(chainLinkOf(last), { ...last, devSeq: to.devSeq + 1, prevHash: to.prevHash });
}

const genesisOf = (spaceId: string) =>
  W.buildGenesis(alice.w, { spaceId, counters: START, seen: {} }, alice.recipient);
const next = (spaceId: string, b: W.BuiltTransition): W.KeyringView => {
  const parent = chainLinkOf(b.records.at(-1) as Rec);
  return { spaceId, seen: {}, recipients, counters: b.counters, state: b.state, parent, ek: b.ek };
};
const add = (p: Person, history: W.Add['history']): W.Add => ({
  ...p.user,
  role: 'member',
  history,
});
const addDave = { adds: [add(dave, 'all')] };
const genesis = await genesisOf(SPACE);
const view0 = next(SPACE, genesis);
const bobCarol = { adds: [add(bob, 'all'), add(carol, 'from-join')] };
const t1 = await W.buildTransition(alice.w, view0, bobCarol);
const view1 = next(SPACE, t1);
const valid = (view: W.KeyringView, b: W.BuiltTransition, covered = NONE) =>
  K.validateTransition(view.state, view.parent, asTransition(b, covered)).valid;
const op = (action: string, p: Person, role: string) => ({
  kind: 'membership',
  action,
  ...p.user,
  role,
});

async function refuses(reason: string, by: Person, fn: (w: W.Writer) => Promise<unknown>) {
  const sign = vi.spyOn(by.w.store, 'sign');
  const error = await fn(by.w).catch((e: unknown) => (e as W.KeyringWriteError).code);
  expect([error, sign.mock.calls.length]).toEqual([reason, 0]);
  sign.mockRestore();
}

describe('buildGenesis', () => {
  it('writes add(admin), member_list, epoch 0 last with a null keyringHead, chained', () => {
    const t = asTransition(genesis);
    expect(K.validateGenesis(t).valid).toBe(true);
    expect(t.records.map((r) => r.payload)).toMatchObject([
      op('add', alice, 'admin'),
      { kind: 'member_list' },
    ]);
    expect([t.epochRecord.payload.epoch, t.epochRecord.keyringHead]).toEqual([0, null]);
    expectChained(genesis.records, START, genesis.counters);
  });
});

describe('buildTransition', () => {
  it('adds (historyFrom e+1 for from-join); epoch record last under K_pub, the rest under EK', () => {
    expect(valid(view0, t1)).toBe(true);
    expect(t1.records.map((r) => read(r, [t1.ek, K.kPub(SPACE)]).keyIndex)).toEqual([0, 0, 0, 1]);
    expect(t1.state.members.get(K.memberKey(carol.user))?.historyFrom).toBe(1);
    expectChained(t1.records, genesis.counters, t1.counters);
  });

  it('removes with the target role at e and no historyFrom; rotates', async () => {
    const removed = await W.buildTransition(alice.w, view1, { removes: [carol.user] });
    expect(valid(view1, removed)).toBe(true);
    expect(asTransition(removed).records[0]?.payload).toEqual(op('remove', carol, 'member'));
    const rotation = await W.buildTransition(alice.w, view1, {});
    expect([valid(view1, rotation), rotation.records.length]).toEqual([true, 1]);
  });

  const unsigned = { ...dave.recipient, uekBindingSig: new Uint8Array(64) };
  const refusals: [string, Person, Partial<W.KeyringView>, W.KeyringChange][] = [
    ['author_not_admin', bob, {}, {}],
    ['too_many_members', alice, {}, { adds: people.slice(3).map((p) => add(p, 'all')) }],
    ['remove_own_author', alice, {}, { removes: [alice.user] }],
    ['remove_non_member', alice, {}, { removes: [dave.user] }],
    ['add_existing_member', alice, {}, { adds: [add(bob, 'all')] }],
    ['duplicate_user', alice, {}, { adds: [add(dave, 'all'), add(dave, 'from-join')] }],
    ['missing_recipient', alice, { recipients: recipients.slice(0, 3) }, addDave],
    ['untrusted_recipient', alice, { recipients: [...recipients.slice(0, 3), unsigned] }, addDave],
  ];
  it.each(refusals)('refuses %s before signing anything', async (reason, by, over, change) => {
    await refuses(reason, by, (w) => W.buildTransition(w, { ...view1, ...over }, change));
  });
});

describe('buildRoleChange', () => {
  it('writes the role record under EK_e and a rotation whose seen covers it', async () => {
    const { role, transition } = await W.buildRoleChange(alice.w, view1, bob.user, 'admin');
    const [record] = role.records as [Rec];
    const payload = read(record, [t1.ek]).inner.payload as K.MembershipPayload;
    expect([record.epoch, payload]).toEqual([1, op('role', bob, 'admin')]);
    const seen = read(transition.records.at(-1), [K.kPub(SPACE)]).inner.seen;
    expect(seen[alice.w.deviceId]).toBeGreaterThanOrEqual(record.devSeq);
    const change = { author: alice.user, authorDeviceId: alice.w.deviceId, devSeq: record.devSeq };
    const covered = { roleChanges: [{ ...change, payload }], keyShares: [] };
    expect(valid(view1, transition, covered)).toBe(true);
    expect(transition.state.members.get(K.memberKey(bob.user))?.role).toBe('admin');
    expectChained([...role.records, ...transition.records], view1.counters, transition.counters);
  });

  it.each([
    ['no_admin', alice, alice.user, 'member'],
    ['not_a_member', alice, dave.user, 'admin'],
    ['author_not_admin', bob, bob.user, 'admin'],
  ] as const)('refuses %s', async (reason, by, target, role) => {
    await refuses(reason, by, (w) => W.buildRoleChange(w, view1, target, role));
  });
});

describe('buildLeave', () => {
  it('writes one remove of its own user at its role under EK_e and no epoch record', async () => {
    const leave = await W.buildLeave(carol.w, { ...view1, counters: START });
    expect(leave.records.map((r) => [r.epoch, read(r, [t1.ek], carol).inner.payload])).toEqual([
      [1, op('remove', carol, 'member')],
    ]);
    await refuses('not_a_member', dave, (w) => W.buildLeave(w, view1));
  });
});

describe('buildWithdrawal', () => {
  it('deletes its own version-1 keyring record at version 2 under the newest EK', async () => {
    const refused = t1.records[0] as Rec;
    const withdrawal = await W.buildWithdrawal(alice.w, view1, refused);
    const [record] = withdrawal.records as [Rec];
    expect([record.recordId, record.version, record.epoch]).toEqual([refused.recordId, 2, 1]);
    expect(read(record, [t1.ek]).inner).toMatchObject({ deleted: true, payload: null });
    expectChained(withdrawal.records, view1.counters, withdrawal.counters);
    await refuses('not_withdrawable', alice, (w) => W.buildWithdrawal(w, view1, record));
    const other = { ...refused, authorDeviceId: bob.w.deviceId };
    await refuses('not_withdrawable', alice, (w) => W.buildWithdrawal(w, view1, other));
  });
});

describe('buildLinkedTransitions', () => {
  it('writes the same change into the wallet and its chat, each valid in its own space', async () => {
    const chat0 = next(CHAT, await genesisOf(CHAT));
    const fromJoin = { adds: [add(dave, 'from-join')] };
    const linked = await W.buildLinkedTransitions(alice.w, view1, chat0, fromJoin);
    expect([valid(view1, linked.wallet), valid(chat0, linked.chat)]).toEqual([true, true]);
    const spaces = [linked.wallet, linked.chat].map((b) => b.records[0]?.spaceId);
    expect(spaces).toEqual([SPACE, CHAT]);
    const from = [linked.wallet, linked.chat].map((b) =>
      b.state.members.get(K.memberKey(dave.user)),
    );
    expect(from.map((m) => m?.historyFrom)).toEqual([2, 1]);
    await refuses('same_space', alice, (w) => W.buildLinkedTransitions(w, view1, view1, {}));
  });
});
