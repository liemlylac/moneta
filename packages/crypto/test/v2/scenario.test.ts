import { v7 as uuidv7 } from 'uuid';
import { describe, expect, it } from 'vitest';
import { publicKeyFromJwk } from '../../src/v2/device-keystore.js';
import * as L from '../../src/v2/device-link.js';
import * as H from '../../src/v2/history.js';
import * as I from '../../src/v2/identity.js';
import { assessSpace, type HeldEntry } from '../../src/v2/integrity.js';
import * as K from '../../src/v2/keyring.js';
import { admitJoiner } from '../../src/v2/keyring-joiner.js';
import { replayKeyring, type Held, type HeldRow } from '../../src/v2/keyring-replay.js';
import * as W from '../../src/v2/keyring-writer.js';
import * as R from '../../src/v2/records.js';
import * as Rec from '../../src/v2/recovery.js';
import * as Rev from '../../src/v2/revocation.js';
import * as S from '../../src/v2/sas.js';
import { MemoryKeyStore } from '../../src/v2/testing/memory-keystore.js';
import { writeBlocks } from '../../src/v2/write-rules.js';

// The whole Phase 1b story against one in-memory server; each test builds on the previous one.
const SERVER = 'a.example';
const SPACE = uuidv7();
const START: W.Counters = { devSeq: 0, prevHash: R.GENESIS_PREV_HASH };
const NOW = 1_766_300_000_000;

type Person = { ref: I.UserRef; keys: I.UserKeys };
type Device = W.Writer & { owner: Person; cert: I.DeviceCert; certSig: Uint8Array; c: W.Counters };
type Epoch = { epoch: number; ek: Uint8Array; head: R.KeyringHead };
type Money = H.Money;

const person = (name: string): Person => ({
  ref: { userId: `u_${name}`, serverName: SERVER },
  keys: I.generateUserKeys(),
});

async function enrol(owner: Person, store = new MemoryKeyStore(), dskPub?: Uint8Array) {
  const pub = dskPub ?? publicKeyFromJwk(await store.generateSigningKey());
  const deviceId = uuidv7();
  const level = store.securityLevel();
  const cert = { ...owner.ref, deviceId, dskPub: pub, securityLevel: level, createdAt: NOW };
  const certSig = I.signObject(I.deviceCertCodec, cert, owner.keys.umk.secretKey);
  const device: Device = { store, deviceId, user: owner.ref, owner, cert, certSig, c: START };
  return device;
}

// What a reader holds for the author: the served cert and the UMK it pinned for that user.
const ctxOf = (d: Device, trust: R.UmkTrust = 'pinned', owner = d.owner): R.AuthorContext => ({
  cert: d.cert,
  certSig: d.certSig,
  author: { ...owner.ref, umkPub: owner.keys.umk.publicKey, trust },
});

function recipient(p: Person, trust: R.UmkTrust = 'pinned', uekPub = p.keys.uek.publicKey) {
  const binding = { ...p.ref, uekPub: p.keys.uek.publicKey };
  const uekBindingSig = I.signObject(I.uekBindingCodec, binding, p.keys.umk.secretKey);
  const umkPub = p.keys.umk.publicKey;
  return { ...p.ref, uekPub, uekBindingSig, umkPub, trust } satisfies K.BundleRecipient;
}

const server: HeldRow[] = [];
function push(d: Device, built: { records: R.RecordEnvelope[]; counters: W.Counters }) {
  d.c = built.counters;
  return built.records.map((record) => {
    const row = { seq: server.length + 1, record, ctx: ctxOf(d) };
    server.push(row);
    return record;
  });
}

const last = (t: { records: R.RecordEnvelope[] }) => t.records.at(-1) as R.RecordEnvelope;
const epochOf = (t: W.BuiltTransition): Epoch => ({
  epoch: t.epoch,
  ek: t.ek,
  head: R.keyringHeadOf(R.chainLinkOf(last(t))),
});

async function writeTx(d: Device, at: Epoch, payload: unknown, recordId = uuidv7(), version = 1) {
  const header = { spaceId: SPACE, recordId, epoch: at.epoch, schemaVersion: 1, version };
  const own = { authorDeviceId: d.deviceId, devSeq: d.c.devSeq + 1, prevHash: d.c.prevHash };
  const inner = { payload, deleted: false, seen: {}, keyringHead: at.head };
  const record = await R.encryptRecord({ ...header, ...own }, inner, at.ek, d.store);
  const link = R.chainLinkOf(record);
  const counters = {
    devSeq: own.devSeq,
    prevHash: R.recordHash(link, link.nonce, link.ciphertextHash),
  };
  return push(d, { records: [record], counters })[0] as R.RecordEnvelope;
}

const open = (record: R.RecordEnvelope, ctx: R.AuthorContext, keys: readonly Uint8Array[]) => {
  const reading = R.verifyRecord(record, { ...ctx, canWrite: () => true, keys });
  if (reading.status !== 'verified') throw new Error(reading.status);
  return reading.inner;
};
const refused = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    if (e instanceof Error && 'code' in e && typeof e.code === 'string') return e.code;
    throw e;
  }
  return 'accepted';
};

const joinAs = (p: Person, entries: readonly Held[] = server) =>
  admitJoiner({
    ...{ spaceId: SPACE, entries, self: p.ref, uekSecret: p.keys.uek.secretKey },
    ...{ ownDevices: new Set<string>(), isRevokedAbove: () => false, fullResync: true },
  });
const keysOf = (r: { chain: { bundle?: K.Bundle | undefined }[] }) =>
  r.chain.flatMap(({ bundle }) => (bundle ? [bundle.ek, ...(bundle.hk ? [bundle.hk] : [])] : []));
const tipOf = (r: { chain: { state: K.KeyringState }[] }) => r.chain.at(-1)?.state;

const alice = person('alice');
const bob = person('bob');
const carol = person('carol');
const mallory = person('mallory');
const words = Rec.generateRecoveryKey();
type T = W.BuiltTransition;
type E = R.RecordEnvelope;
const s = {} as Record<'d1' | 'd2', Device> & Record<'g' | 't1' | 't2', T> & { backup: Uint8Array };
const x = {} as Record<'tx0' | 'tx0v2' | 'adjustment' | 'tx1' | 'tx2', E>;

describe('Phase 1b scenario', () => {
  it('register: Alice enrols her first device and seals a backup under the 12 words', async () => {
    s.d1 = await enrol(alice);
    const ok = I.verifyObject(I.deviceCertCodec, s.d1.cert, s.d1.certSig, alice.keys.umk.publicKey);
    expect(ok).toEqual({ ok: true });
    s.backup = Rec.sealBackup(
      Rec.deriveBackupKey(Rec.recoveryEntropy(words)),
      alice.keys,
      alice.ref,
    );
    // The blob is bound to its owner: the server cannot hand Alice's blob to Mallory's account.
    const key = Rec.deriveBackupKey(Rec.recoveryEntropy(words));
    expect(() => Rec.openBackup(key, s.backup, mallory.ref)).toThrow();
  });

  it('link a second device: the QR channel carries the user keys; the relay cannot', async () => {
    const store = new MemoryKeyStore();
    const dskPub = publicKeyFromJwk(await store.generateSigningKey());
    const offer = L.createLinkOffer(SERVER, alice.ref.userId);
    const scanned = L.acceptLinkQr(L.decodeLinkQr(L.encodeLinkQr(offer.qr)), alice.ref);
    const toNew = scanned.channel.seal(Rec.encodeUserSecrets(alice.keys));
    // A relay that substitutes its own ephemeral key derives another channel key.
    const relay = L.acceptLinkQr(offer.qr, alice.ref);
    expect(() => L.completeLinkOffer(offer, relay.ephPubOld).open(toNew)).toThrow();
    const channel = L.completeLinkOffer(offer, scanned.ephPubOld);
    const received = Rec.decodeUserSecrets(channel.open(toNew));
    expect(received).toEqual(alice.keys);
    // Back channel: the old device signs the new device's key into a certificate.
    const sent = scanned.channel.open(channel.seal(dskPub));
    s.d2 = await enrol(alice, store, sent);
    const ok = I.verifyObject(I.deviceCertCodec, s.d2.cert, s.d2.certSig, alice.keys.umk.publicKey);
    expect(ok).toEqual({ ok: true });
  });

  it('wallet: Alice creates a space and her second device records a transaction', async () => {
    const space = { spaceId: SPACE, counters: s.d1.c, seen: {} };
    s.g = await W.buildGenesis(s.d1, space, recipient(alice));
    push(s.d1, s.g);
    x.tx0 = await writeTx(s.d2, epochOf(s.g), { currency: 'VND', amount: 50_000 });
    const asAlice = replayKeyring({
      ...{ spaceId: SPACE, entries: server, self: alice.ref, uekSecret: alice.keys.uek.secretKey },
      ...{ ownDevices: new Set([s.d1.deviceId, s.d2.deviceId]), isRevokedAbove: () => false },
      fullResync: true,
    });
    expect(asAlice.chain.map((c) => c.bundle)).toEqual([{ ek: s.g.ek, hk: s.g.hk }]);
    expect(open(x.tx0, ctxOf(s.d2), keysOf(asAlice)).payload).toEqual({
      currency: 'VND',
      amount: 50_000,
    });
  });

  it('share with B: Alice pins Bob, adds him (all) and Carol (from-join)', async () => {
    const recipients = [recipient(alice), recipient(bob), recipient(carol)];
    const view = (t: W.BuiltTransition): W.KeyringView => ({
      ...{ spaceId: SPACE, seen: {}, counters: s.d1.c, state: t.state, ek: t.ek },
      ...{ parent: R.chainLinkOf(last(t)), recipients },
    });
    const adds: W.Add[] = [
      { ...bob.ref, role: 'member', history: 'all' },
      { ...carol.ref, role: 'member', history: 'from-join' },
    ];
    // INVARIANT #13: a UEK the server swapped in, or an unpinned UMK, is never sealed to.
    const swapped = [recipient(alice), recipient(bob, 'pinned', mallory.keys.uek.publicKey)];
    const unpinned = [recipient(alice), recipient(bob, 'untrusted')];
    for (const bad of [swapped, unpinned])
      await expect(
        W.buildTransition(s.d1, { ...view(s.g), recipients: [...bad, recipient(carol)] }, { adds }),
      ).rejects.toMatchObject({ code: 'untrusted_recipient' });
    expect(I.checkPin(undefined, { ...bob.ref, umkPub: bob.keys.umk.publicKey })).toBe('first_use');
    s.t1 = await W.buildTransition(s.d1, view(s.g), { adds });
    push(s.d1, s.t1);

    const e1 = epochOf(s.t1);
    const hv = { spaceId: SPACE, seen: {}, state: s.t1.state, parent: R.chainLinkOf(last(s.t1)) };
    const snapshot = {
      schemaVersion: 1,
      balances: [{ currency: 'VND', amount: 50_000 }],
      config: {},
    };
    const [opening] = push(
      s.d1,
      await H.buildOpeningSnapshot(s.d1, { ...hv, counters: s.d1.c, ek: e1.ek }, snapshot),
    );
    x.tx1 = await writeTx(s.d1, e1, { currency: 'VND', amount: 20_000 });
    const edit = { recordId: x.tx0.recordId, version: 2, schemaVersion: 1, originEpoch: 0 };
    const change = { deleted: false, at: NOW, before: [{ currency: 'VND', amount: 50_000 }] };
    const after: Money[] = [{ currency: 'VND', amount: 45_000 }];
    const hview = { ...hv, counters: s.d1.c, ek: e1.ek, hk: s.t1.hk };
    const built = await H.buildEdit(s.d1, hview, { ...edit, ...change, after, payload: after[0] });
    [x.tx0v2, x.adjustment] = push(s.d1, built) as [R.RecordEnvelope, R.RecordEnvelope];

    const asBob = joinAs(bob);
    const asCarol = joinAs(carol);
    expect(asBob.chain.map((c) => c.bundle)).toEqual([{ ek: s.t1.ek, hk: s.t1.hk }]);
    // INVARIANT #14: Carol gets EK_1 only; nothing she holds opens a pre-join version.
    expect(asCarol.chain.map((c) => c.bundle)).toEqual([{ ek: s.t1.ek }]);
    for (const [pre, by] of [
      [x.tx0, s.d2],
      [x.tx0v2, s.d1],
    ] as const)
      expect(refused(() => open(pre, ctxOf(by), keysOf(asCarol)))).toBe('bad_ciphertext');
    expect(open(x.tx0v2, ctxOf(s.d1), keysOf(asBob)).payload).toEqual(after[0]);

    // Carol's balance from snapshot + post-join + adjustment equals Bob's from the full history.
    const read = (r: R.RecordEnvelope, keys: Uint8Array[]) => open(r, ctxOf(s.d1), keys).payload;
    const carolKeys = keysOf(asCarol);
    const snap = read(opening as R.RecordEnvelope, carolKeys) as H.OpeningSnapshotPayload;
    const state = tipOf(asCarol) as K.KeyringState;
    const balances = H.acceptOpeningSnapshot(state, carol.ref, {
      author: alice.ref,
      epoch: 1,
      payload: snap,
    });
    const carolSees = H.balanceOf({
      snapshot: balances,
      transactions: [read(x.tx1, carolKeys) as Money],
      adjustments: [read(x.adjustment, carolKeys) as H.AdjustmentPayload],
    });
    const full = [read(x.tx0v2, keysOf(asBob)), read(x.tx1, keysOf(asBob))] as Money[];
    expect(carolSees).toEqual(H.balanceOf({ transactions: full }));
    expect(carolSees.get('VND')).toBe(65_000n);
  });

  it('B verifies A by SAS, cross-signs her UMK and reads her records as verified', () => {
    const tx = uuidv7();
    const party = (p: Person): S.SasParticipant => ({ ...p.ref, umkPub: p.keys.umk.publicKey });
    const [a, b] = [party(alice), party(bob)];
    const [epkA, epkB] = [S.generateSasKeyPair(), S.generateSasKeyPair()];
    const commitment = S.sasCommitment(tx, epkA.publicKey);
    const both = { transactionId: tx, epkA: epkA.publicKey, epkB: epkB.publicKey };
    const onA = S.deriveSas({ ...both, ownSecret: epkA.secretKey, a: a, b: b });
    const onB = S.deriveSas({ ...both, ownSecret: epkB.secretKey, a: a, b: b, commitment });
    expect(S.sasEmoji(onB)).toEqual(S.sasEmoji(onA));
    // The server presenting Mallory's UMK as Alice's gives Bob other emoji.
    const mitm = { ...a, umkPub: mallory.keys.umk.publicKey };
    const fooled = S.deriveSas({ ...both, ownSecret: epkB.secretKey, a: mitm, b: b, commitment });
    expect(S.sasEmoji(fooled)).not.toEqual(S.sasEmoji(onA));

    const { crossSign, signature } = S.crossSignVerified(a, bob.keys.umk.secretKey);
    const ok = I.verifyObject(I.crossSignCodec, crossSign, signature, bob.keys.umk.publicKey);
    expect([ok, crossSign.umkPub]).toEqual([{ ok: true }, alice.keys.umk.publicKey]);
    expect(open(x.tx1, ctxOf(s.d1, 'verified'), keysOf(joinAs(bob))).payload).toEqual({
      currency: 'VND',
      amount: 20_000,
    });
  });

  it('revoke B: Alice removes Bob; Bob cannot read the new epoch, Carol can', async () => {
    const recipients = [recipient(alice), recipient(carol)];
    const view: W.KeyringView = {
      ...{ spaceId: SPACE, seen: {}, counters: s.d1.c, state: s.t1.state, ek: s.t1.ek },
      ...{ parent: R.chainLinkOf(last(s.t1)), recipients },
    };
    s.t2 = await W.buildTransition(s.d1, view, { removes: [bob.ref] });
    push(s.d1, s.t2);
    x.tx2 = await writeTx(s.d1, epochOf(s.t2), { currency: 'VND', amount: 1_000 });

    const asBob = joinAs(bob);
    expect(tipOf(asBob)?.epoch).toBe(1);
    expect(keysOf(asBob)).not.toContainEqual(s.t2.ek);
    for (const r of [x.tx2, s.t2.records[0] as R.RecordEnvelope])
      expect(refused(() => open(r, ctxOf(s.d1), keysOf(asBob)))).toBe('bad_ciphertext');
    const asCarol = joinAs(carol);
    expect([...(tipOf(asCarol)?.members.keys() ?? [])].sort()).toEqual(
      [alice.ref, carol.ref].map(K.memberKey).sort(),
    );
    expect(open(x.tx2, ctxOf(s.d1), keysOf(asCarol)).payload).toEqual({
      currency: 'VND',
      amount: 1_000,
    });
    // The server reordering what it serves changes nothing: replay follows the signed chain.
    const reordered = server.map((row, i) => ({ ...row, seq: server.length - i }));
    expect(joinAs(carol, reordered).chain).toEqual(asCarol.chain);
  });

  it('recover on a blank device from the 12 words and the server-stored backup', async () => {
    const typed = Rec.recoveryEntropy(words.toUpperCase());
    const keys = Rec.openBackup(Rec.deriveBackupKey(typed), s.backup, alice.ref);
    expect(keys).toEqual(alice.keys);
    const d3 = await enrol({ ref: alice.ref, keys });
    const restored = replayKeyring({
      ...{ spaceId: SPACE, entries: server, self: alice.ref, uekSecret: keys.uek.secretKey },
      ...{ ownDevices: new Set([s.d1.deviceId, s.d2.deviceId, d3.deviceId]), fullResync: true },
      isRevokedAbove: () => false,
    });
    expect(restored.chain.map((c) => c.state.epoch)).toEqual([0, 1, 2]);
    const keysHeld = keysOf(restored);
    expect(open(x.tx0, ctxOf(s.d2), keysHeld).payload).toEqual({ currency: 'VND', amount: 50_000 });
    expect(open(x.tx0v2, ctxOf(s.d1), keysHeld).payload).toEqual({
      currency: 'VND',
      amount: 45_000,
    });
    const note = await writeTx(d3, epochOf(s.t2), { currency: 'VND', amount: 3_000 });
    expect(open(note, ctxOf(d3), keysOf(joinAs(carol))).payload).toEqual({
      currency: 'VND',
      amount: 3_000,
    });
  });
});

describe('Phase 1b scenario: attacks', () => {
  it('rejects a forged-author record', async () => {
    const md = await enrol(mallory);
    const keys = keysOf(joinAs(carol));
    const forged = await R.encryptRecord(
      { ...x.tx2, recordId: uuidv7(), devSeq: 1, prevHash: R.GENESIS_PREV_HASH },
      { payload: { currency: 'VND', amount: 1 }, deleted: false, seen: {}, keyringHead: null },
      s.t2.ek,
      md.store,
    );
    expect(refused(() => open(forged, ctxOf(s.d1), keys))).toBe('bad_signature');
    // The server serves Mallory's cert for Alice's device: it does not chain to Alice's UMK.
    const cert = { ...md.cert, ...alice.ref, deviceId: s.d1.deviceId };
    const certSig = I.signObject(I.deviceCertCodec, cert, mallory.keys.umk.secretKey);
    const served = { ...ctxOf(s.d1), cert, certSig };
    expect(refused(() => open(forged, served, keys))).toBe('bad_device_cert');
    // Ciphertext swapped between two of Alice's records.
    const swapped = { ...x.tx2, nonce: x.tx1.nonce, ciphertext: x.tx1.ciphertext };
    expect(refused(() => open(swapped, ctxOf(s.d1), [...keys, s.t1.ek]))).toBe('bad_signature');
  });

  it('rejects a rolled-back version', () => {
    const keys = [s.g.ek, s.t1.ek, s.t1.hk];
    expect(open(x.tx0, ctxOf(s.d2), keys).deleted).toBe(false);
    expect(open(x.tx0v2, ctxOf(s.d1), keys).deleted).toBe(false);
    // Both copies verify on their own: the held version is what stops the server rolling back.
    const guard = () => {
      R.checkRollback(x.tx0v2.version, x.tx0.version);
    };
    expect(refused(guard)).toBe('rollback');
    const relabelled = { ...x.tx0, version: 3 };
    expect(refused(() => open(relabelled, ctxOf(s.d2), keys))).toBe('bad_signature');
  });

  it('ignores a member the server added', async () => {
    // Mallory, whom the server made Carol pin on first use, writes a transition adding herself.
    const md = await enrol(mallory);
    const t2State = s.t2.state;
    const forged = new Map(t2State.members).set(K.memberKey(mallory.ref), {
      ...mallory.ref,
      role: 'admin' as const,
    });
    const view: W.KeyringView = {
      ...{
        spaceId: SPACE,
        seen: {},
        counters: START,
        ek: s.t2.ek,
        parent: R.chainLinkOf(last(s.t2)),
      },
      ...{
        state: { epoch: 2, members: forged },
        recipients: [alice, carol, mallory].map((p) => recipient(p)),
      },
    };
    const injected = await W.buildTransition(md, view, { adds: [] });
    const entries = [
      ...server,
      ...injected.records.map((record, i) => ({
        seq: server.length + 1 + i,
        record,
        ctx: ctxOf(md),
      })),
    ];
    const asCarol = joinAs(carol, entries);
    expect(tipOf(asCarol)?.epoch).toBe(2);
    expect(tipOf(asCarol)?.members.has(K.memberKey(mallory.ref))).toBe(false);
    const key = `${last(injected).recordId}/1`;
    expect(asCarol.records.get(key)).toMatchObject({
      state: 'skipped',
      reason: 'author_not_admin',
    });
  });

  it("detects a hidden revocation: Carol refuses to write until Bob's removal is served", () => {
    const remove = s.t2.records[0] as R.RecordEnvelope;
    const hidden = server.filter((row) => row.record !== remove);
    const blocks = (entries: HeldRow[], epoch: number) =>
      writeBlocks({
        spaceId: SPACE,
        entries,
        keyring: joinAs(carol, entries),
        isRevoked: () => false,
        epoch,
      });
    const shown = blocks(hidden, 1);
    expect(tipOf(joinAs(carol, hidden))?.epoch).toBe(1);
    expect(shown.map((b) => b.code)).toContain('W5b');
    expect(shown.flatMap((b) => b.recordIds)).toContain(last(s.t2).recordId);
    expect(blocks(server, 2)).toEqual([]);
  });

  it('rejects an inflated version', async () => {
    const asCarol = joinAs(carol);
    const dc = await enrol(carol);
    const held = (r: R.RecordEnvelope, d: Device): HeldEntry => ({
      link: R.chainLinkOf(r),
      stub: false,
      inner: open(r, ctxOf(d), keysOf(asCarol)),
    });
    const base = [held(x.tx1, s.d1)];
    expect(assessSpace(base).inflated).toEqual([]);
    // Carol's device jumps Alice's record from version 1 to 5 to win last-writer-wins.
    const jump = await writeTx(
      dc,
      epochOf(s.t2),
      { currency: 'VND', amount: 1 },
      x.tx1.recordId,
      5,
    );
    const assessed = assessSpace([...base, held(jump, dc)]);
    expect(assessed.inflated).toEqual([{ recordId: x.tx1.recordId, version: 5 }]);
    expect(assessed.complete).toBe(false);
  });

  it("rejects a revoked device's later records", async () => {
    const revocation: Rev.DeviceRevocation = {
      ...{ ...alice.ref, deviceId: s.d2.deviceId, reason: 'retired', revokedAt: NOW },
      cutoffs: [{ spaceId: SPACE, devSeq: s.d2.c.devSeq }],
    };
    const signed = (by: Person, r = revocation) => ({
      revocation: r,
      signature: I.signObject(Rev.deviceRevocationCodec, r, by.keys.umk.secretKey),
    });
    const fake = signed(mallory, { ...revocation, deviceId: s.d1.deviceId, cutoffs: [] });
    const { index, rejected } = Rev.buildRevocationIndex(
      alice.ref,
      [alice.keys.umk.publicKey],
      [signed(alice), fake],
    );
    expect([rejected, Rev.isRevoked(index, s.d1.deviceId)]).toEqual([[fake], false]);
    // The stolen device keeps a valid key and signs a later record; the cutoff refuses it.
    const later = await writeTx(s.d2, epochOf(s.t2), { currency: 'VND', amount: 9_000_000 });
    const keys = keysOf(joinAs(carol));
    const ctx = { ...ctxOf(s.d2), revocation: index };
    expect(open(later, ctxOf(s.d2), keys).payload).toMatchObject({ amount: 9_000_000 });
    expect(refused(() => open(later, ctx, keys))).toBe('revoked_device');
    expect(open(x.tx0, ctx, [s.g.ek]).payload).toMatchObject({ amount: 50_000 });
  });
});
