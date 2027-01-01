import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import * as root from '../src/index.js';
import * as aead from '../src/aead.js';
import * as deviceId from '../src/device-id.js';
import * as deviceLink from '../src/device-link.js';
import * as dpop from '../src/dpop.js';
import * as encoding from '../src/encoding.js';
import * as escrow from '../src/escrow.js';
import * as history from '../src/history.js';
import * as integrity from '../src/integrity.js';
import * as kdf from '../src/kdf.js';
import * as keyring from '../src/keyring.js';
import * as joiner from '../src/keyring-joiner.js';
import * as replay from '../src/keyring-replay.js';
import * as writer from '../src/keyring-writer.js';
import * as recovery from '../src/recovery.js';
import * as revocation from '../src/revocation.js';
import * as sso from '../src/sso-nonce.js';
import * as rules from '../src/write-rules.js';

const loaded = vi.hoisted(() => ({ opaque: false }));
vi.mock('@serenity-kit/opaque', (original) => {
  loaded.opaque = true;
  return original();
});

// The exact share of each module at the package root: a missing or an extra name fails.
const SURFACE: [object, string][] = [
  [deviceId, 'deriveDeviceId deviceIdMatches'],
  [
    integrity,
    'assessSpace checkpointDue completeFloors inflatedVersions purgeFloors seenFor stubsOnTop',
  ],
  [keyring, 'KeyringError MAX_MEMBERS kPub memberKey parseKeyringPayload'],
  [
    writer,
    'KEYRING_SCHEMA_VERSION KeyringWriteError buildGenesis buildLeave buildLinkedTransitions buildRoleChange buildTransition buildWithdrawal',
  ],
  [replay, 'replayFrom replayKeyring'],
  [joiner, 'admitJoiner checkMemberList'],
  [rules, 'redoAllowed rewriteTarget writeBadges writeBlocks'],
  [
    history,
    'HistoryError acceptOpeningSnapshot balanceOf buildEdit buildOpeningSnapshot buildSnapshotUpdate buildUpgrade editKeyClass fromJoinPosition openBalances openKeyShare purgeHint snapshotContents snapshotCut snapshotOutdated walletView',
  ],
  [
    revocation,
    'RevocationError buildRevocationIndex deviceRevocationCodec evaluateUmkRotations isRevoked rotateCompromised umkRotationCodec withinRevocationCutoff',
  ],
  [
    recovery,
    'RecoveryError decodeUserSecrets deriveBackupKey encodeUserSecrets generateRecoveryKey openBackup recoveryEntropy sealBackup',
  ],
  [
    deviceLink,
    'DeviceLinkError acceptLinkQr completeLinkOffer createLinkOffer decodeLinkQr encodeLinkQr',
  ],
  [dpop, 'createDpopProof jwkThumbprint verifyDpopProof'],
  [sso, 'SsoNonceError ssoNonceString'],
  [
    escrow,
    'EscrowError checkEscrowPassword createEscrow escrowRecordKey openSealedPepper restoreEscrow',
  ],
  [aead, ''],
  [encoding, ''],
  [kdf, ''],
];
const OPAQUE =
  'OpaqueError canonicalEmail clientFinishLogin clientFinishRegistration clientStartLogin clientStartRegistration createServerSetup serverFinishLogin serverRegistrationResponse serverStartLogin validateServerSetup';

const exported: Record<string, unknown> = root;
const USER = { userId: 'u_alice', serverName: 'a.example' };
const BOB = { userId: 'u_bob', serverName: 'a.example' };
const SPACE = '01890a5d-ac96-774b-bcce-b30200000a01';
const flip = (b: Uint8Array) => b.map((v, i) => (i === b.length - 1 ? v ^ 1 : v));

async function person(user: root.UserRef, deviceId: string) {
  const { uek, umk } = root.generateUserKeys();
  const store = new root.MemoryKeyStore();
  const dskPub = root.publicKeyFromJwk(await store.generateSigningKey());
  const cert = { ...user, deviceId, dskPub, securityLevel: 'software' as const, createdAt: 1 };
  const certSig = root.signObject(root.deviceCertCodec, cert, umk.secretKey);
  const author = { ...user, umkPub: umk.publicKey, trust: 'pinned' as const };
  const binding = { ...user, uekPub: uek.publicKey };
  const uekBindingSig = root.signObject(root.uekBindingCodec, binding, umk.secretKey);
  const recipient: root.BundleRecipient = { ...author, uekPub: uek.publicKey, uekBindingSig };
  const w: root.Writer = { store, deviceId, user };
  return { user, uek, umk, ctx: { cert, certSig, author }, recipient, w };
}

describe('package root surface', () => {
  it('does not load OPAQUE until a client step is called', async () => {
    expect(root.canonicalEmail(' Alice@Example.COM ')).toBe('alice@example.com');
    expect(loaded.opaque).toBe(false);
    await root.clientStartLogin('correct horse');
    expect(loaded.opaque).toBe(true);
  });

  it('exports exactly the listed names of each module, as the tested implementations', () => {
    for (const [module, names] of SURFACE) {
      const present = Object.keys(module).filter((name) => name in root);
      expect(present.sort()).toEqual(names.split(' ').filter(Boolean).sort());
      for (const name of present)
        expect(exported[name], name).toBe((module as Record<string, unknown>)[name]);
    }
  });

  it('exports email canonicalization and the OPAQUE client steps', async () => {
    const opaque: Record<string, unknown> = await import('../src/opaque.js');
    const present = Object.keys(opaque).filter((name) => name in root);
    expect(present.sort()).toEqual(OPAQUE.split(' '));
  });

  it('exports the associated types (checked by tsc)', () => {
    expectTypeOf<[root.HeldEntry, root.SpaceIntegrity, root.CheckpointFloors]>().toEqualTypeOf<
      [integrity.HeldEntry, integrity.SpaceIntegrity, integrity.CheckpointFloors]
    >();
    expectTypeOf<[root.DevSeqGap, root.DevSeqMap, root.StubRef, root.VersionRef]>().toEqualTypeOf<
      [integrity.DevSeqGap, integrity.DevSeqMap, integrity.StubRef, integrity.VersionRef]
    >();
    expectTypeOf<
      [root.KeyringState, root.KeyringPayload, root.Member, root.Bundle]
    >().toEqualTypeOf<
      [keyring.KeyringState, keyring.KeyringPayload, keyring.Member, keyring.Bundle]
    >();
    expectTypeOf<[root.KeyringView, root.StandaloneView, root.BuiltTransition]>().toEqualTypeOf<
      [writer.KeyringView, writer.StandaloneView, writer.BuiltTransition]
    >();
    expectTypeOf<[root.ReplayInput, root.ReplayResult, root.Held, root.JoinResult]>().toEqualTypeOf<
      [replay.ReplayInput, replay.ReplayResult, replay.Held, joiner.JoinResult]
    >();
    expectTypeOf<[root.WriteInput, root.RewriteTarget, root.RedoHistory]>().toEqualTypeOf<
      [rules.WriteInput, rules.RewriteTarget, rules.RedoHistory]
    >();
    expectTypeOf<[root.HistoryView, root.Edit, root.Money, root.ShareRecord]>().toEqualTypeOf<
      [history.HistoryView, history.Edit, history.Money, history.ShareRecord]
    >();
    expectTypeOf<[root.SignedRotation, root.RevocationIndex, root.SignedCert]>().toEqualTypeOf<
      [revocation.SignedRotation, revocation.RevocationIndex, revocation.SignedCert]
    >();
    expectTypeOf<[root.LinkQr, root.LinkOffer, root.LinkChannel]>().toEqualTypeOf<
      [deviceLink.LinkQr, deviceLink.LinkOffer, deviceLink.LinkChannel]
    >();
    expectTypeOf<[root.DpopClaims, root.Escrow, root.EscrowRecord]>().toEqualTypeOf<
      [dpop.DpopClaims, escrow.Escrow, escrow.EscrowRecord]
    >();
  });
});

describe('flows through root imports', () => {
  it('writes, replays, checks integrity and write rules, and reads a snapshot', async () => {
    const alice = await person(USER, '01890a5d-ac96-774b-bcce-b30200000001');
    const bob = await person(BOB, '01890a5d-ac96-774b-bcce-b30200000002');
    const counters = { devSeq: 0, prevHash: root.GENESIS_PREV_HASH };
    const space = { spaceId: SPACE, counters, seen: {} };
    const genesis = await root.buildGenesis(alice.w, space, alice.recipient);
    const view: root.KeyringView = {
      ...{ spaceId: SPACE, seen: {}, counters: genesis.counters, state: genesis.state },
      ...{ parent: root.chainLinkOf(genesis.records.at(-1)!), ek: genesis.ek },
      recipients: [alice.recipient, bob.recipient],
    };
    const adds = [{ ...BOB, role: 'member' as const, history: 'from-join' as const }];
    const invite = await root.buildTransition(alice.w, view, { adds });
    const records = [...genesis.records, ...invite.records];
    const entries = records.map((record, seq) => ({ seq, record, ctx: alice.ctx }));
    const input: root.ReplayInput = {
      ...{ spaceId: SPACE, entries, self: USER, uekSecret: alice.uek.secretKey },
      ...{ ownDevices: new Set([alice.w.deviceId]), isRevokedAbove: () => false, fullResync: true },
    };
    const keyringResult = root.replayKeyring(input);
    expect(keyringResult.chain.map((c) => c.state.epoch)).toEqual([0, 1]);
    const forged = entries.map((e) => ({
      ...e,
      record: { ...e.record, nonce: flip(e.record.nonce) },
    }));
    expect(() => root.replayKeyring({ ...input, entries: forged })).toThrow(root.RecordError);
    const joined = root.admitJoiner({
      ...{ ...input, self: BOB, uekSecret: bob.uek.secretKey },
      ownDevices: new Set([bob.w.deviceId]),
    });
    expect(joined.chain.at(-1)?.state.members.has(root.memberKey(BOB))).toBe(true);

    const held = records.map((r) => ({ link: root.chainLinkOf(r), stub: false }));
    expect(root.assessSpace(held).complete).toBe(true);
    expect(root.assessSpace(held.filter((_, i) => i !== 1)).complete).toBe(false);
    const write = { spaceId: SPACE, entries, keyring: keyringResult, isRevoked: () => false };
    expect(root.writeBlocks({ ...write, epoch: 1 })).toEqual([]);
    expect(root.writeBlocks({ ...write, epoch: 0 })).toMatchObject([{ code: 'stale_epoch' }]);

    const balances = [{ currency: 'VND', amount: 5000 }];
    const config = { categories: [], budgets: [] };
    const next = {
      ...{ ...view, state: invite.state, ek: invite.ek, counters: invite.counters },
      parent: root.chainLinkOf(invite.records.at(-1)!),
    };
    const content = { balances, config, cut: {}, coveredIds: [] };
    const written = { schemaVersion: 1, maxRecordSize: 65_536, ...content };
    const snapshot = await root.buildOpeningSnapshot(alice.w, next, BOB, written);
    const [record] = snapshot.records as [root.RecordEnvelope];
    const reading = root.verifyRecord(record, {
      ...alice.ctx,
      canWrite: () => true,
      keys: [invite.ek],
    });
    if (reading.status !== 'verified') throw new Error(reading.status);
    const payload = reading.inner.payload as root.OpeningSnapshotPayload;
    const at = { spaceId: SPACE, recordId: record.recordId, version: 1, payload };
    expect(root.openBalances(bob.uek.secretKey, BOB, at)).toEqual(balances);
    expect(root.openBalances(alice.uek.secretKey, BOB, at)).toBeUndefined();
  });

  it('indexes a signed revocation and rejects a forged one', async () => {
    const { umk, w } = await person(USER, '01890a5d-ac96-774b-bcce-b30200000001');
    const reason = 'compromised' as const;
    const revoked = { ...USER, deviceId: w.deviceId, reason, revokedAt: 1, cutoffs: [] };
    const signature = root.signObject(root.deviceRevocationCodec, revoked, umk.secretKey);
    const signed = { revocation: revoked, signature };
    const { index } = root.buildRevocationIndex(USER, [umk.publicKey], [signed]);
    expect(root.isRevoked(index, w.deviceId)).toBe(true);
    const forged = { revocation: revoked, signature: flip(signature) };
    expect(root.buildRevocationIndex(USER, [umk.publicKey], [forged]).rejected).toEqual([forged]);
  });

  it('restores keys from the backup and over a device link, and rejects tampering', () => {
    const keys = root.generateUserKeys();
    const backupKey = root.deriveBackupKey(root.recoveryEntropy(root.generateRecoveryKey()));
    const blob = root.sealBackup(backupKey, keys, USER);
    expect(root.openBackup(backupKey, blob, USER)).toEqual(keys);
    expect(() => root.openBackup(backupKey, flip(blob), USER)).toThrow(root.RecoveryError);

    const offer = root.createLinkOffer(USER.serverName);
    const scanned = root.acceptLinkQr(root.decodeLinkQr(root.encodeLinkQr(offer.qr)), USER);
    const sealed = scanned.channel.seal(root.encodeUserSecrets(keys));
    const channel = root.completeLinkOffer(offer, scanned.ephPubOld);
    expect(() => channel.open(flip(sealed))).toThrow(root.DeviceLinkError);
    expect(root.decodeUserSecrets(channel.open(sealed))).toEqual(keys);
  });

  it('signs a DPoP proof and binds the SSO nonce to its thumbprint', async () => {
    const store = new root.MemoryKeyStore();
    const jkt = root.jwkThumbprint(await store.generateSigningKey());
    const claims = { htm: 'POST', htu: 'https://a.example/auth' };
    const proof = await root.createDpopProof(store, claims);
    expect(dpop.verifyDpopProof(proof, { ...claims, jkt })).toMatchObject({ ok: true });
    expect(dpop.verifyDpopProof(proof, { ...claims, htm: 'GET' })).toMatchObject({ ok: false });
    const random = new Uint8Array(32);
    const nonce = root.ssoNonceString('a.example', jkt, random);
    expect(sso.checkSsoNonce(nonce, 'b.example', jkt, random)).toBe(false);
    expect(() => root.ssoNonceString('a.example', jkt.slice(1), random)).toThrow(
      root.SsoNonceError,
    );
  });

  it('escrows the recovery entropy under its own password', { timeout: 60_000 }, async () => {
    const entropy = root.recoveryEntropy(root.generateRecoveryKey());
    const drawn = crypto.getRandomValues(new Uint8Array(32));
    const { pepper, record } = await root.createEscrow('escrow password', entropy, USER, drawn);
    expect(await root.restoreEscrow('escrow password', pepper, record, USER)).toEqual(entropy);
    await expect(root.restoreEscrow('wrong password', pepper, record, USER)).rejects.toThrow(
      root.EscrowError,
    );
    expect(() => {
      root.checkEscrowPassword('same password', 'same password');
    }).toThrow(root.EscrowError);
  });

  it('registers and logs in with OPAQUE, and refuses a wrong password', async () => {
    const server = await import('../src/opaque.js');
    const setup = await server.createServerSetup();
    const identity = { email: 'alice@example.com', serverName: USER.serverName };
    const serverIdentity = { ...identity, userId: USER.userId };
    const reg = await root.clientStartRegistration('login password');
    const request = { setup, userId: USER.userId, request: reg.message };
    const response = await server.serverRegistrationResponse(request);
    const finish = { password: 'login password', state: reg.state, response, identity };
    const record = await root.clientFinishRegistration(finish);
    const attempt = async (password: string) => {
      const start = await root.clientStartLogin(password);
      const hello = { setup, record, request: start.message, identity: serverIdentity };
      const reply = await server.serverStartLogin(hello);
      const params = { password, state: start.state, response: reply.message, identity };
      return root.clientFinishLogin(params);
    };
    expect((await attempt('login password')).sessionKey.length).toBeGreaterThan(0);
    await expect(attempt('wrong password')).rejects.toMatchObject({ name: 'OpaqueError' });
  });
});
