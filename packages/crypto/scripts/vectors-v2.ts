// Generates test/vectors-v2.json (INVARIANT #8: immutable from the end of Phase 1b). Test-only:
// nothing in src imports it. Run once per process (UUIDv7 keeps state), from packages/crypto:
//   node -e "import('vite').then(async (v) => (await v.runnerImport('./scripts/vectors-v2.ts')).module.writeVectorsV2())"
//   pnpm prettier --write test/vectors-v2.json
import { writeFileSync } from 'node:fs';
import { x25519 } from '@noble/curves/ed25519.js';
import { p256 } from '@noble/curves/nist.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex as hex } from '@noble/hashes/utils.js';
import { v7 as uuidv7 } from 'uuid';
import { seal } from '../src/aead.js';
import * as D from '../src/device-keystore.js';
import * as L from '../src/device-link.js';
import { base64url, createDpopProof, jwkThumbprint, verifyDpopProof } from '../src/dpop.js';
import { list, lp, optional, pad, text, uint } from '../src/encoding.js';
import * as E from '../src/escrow.js';
import * as Ep from '../src/ephemeral.js';
import * as F from '../src/files.js';
import * as H from '../src/history.js';
import { openKey, sealBase, spaceKeyInfo } from '../src/hpke.js';
import * as I from '../src/identity.js';
import { hkdf, label, type HkdfLabel } from '../src/kdf.js';
import * as K from '../src/keyring.js';
import { replayKeyring } from '../src/keyring-replay.js';
import * as W from '../src/keyring-writer.js';
import { pickle, unpickle } from '../src/pickle.js';
import * as R from '../src/records.js';
import * as B from '../src/recovery.js';
import * as V from '../src/revocation.js';
import * as S from '../src/sas.js';
import { checkSsoNonce, ssoNonceString } from '../src/sso-nonce.js';

const T0 = Date.UTC(2026, 11, 1);
const D_REVOKED = '01938c2a-0000-7000-8000-0000000000a9';
export const SPACE = '01938c2a-0000-7000-8000-0000000000e1';
const SERVER = 'moneta.example';
const SPACE_B = '01938c2a-0000-7000-8000-0000000000e2';
const HKDF: HkdfLabel[] = ['moneta:backup:v2', 'moneta:escrow:v2', 'moneta:keyring-public:v2'];
const NO_AAD = new Uint8Array(0);
const fixed = (byte: number, length = 32) => new Uint8Array(length).fill(byte);
type Json = string | number | Uint8Array | readonly number[];
const h = (o: Record<string, Json>) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v instanceof Uint8Array ? hex(v) : v]));
const check = (ok: boolean, what: string) => {
  if (!ok) throw new Error(`read-back failed: ${what}`);
};
const same = (a: Uint8Array | undefined, b: Uint8Array) => a !== undefined && hex(a) === hex(b);

// 16- and 48-byte requests (UUIDv7, noble's blinding) get zeros, so nonces and keys do not depend
// on how often a library blinds; any other length fails the run.
function injectRandomness(): () => void {
  const { crypto } = globalThis;
  const realNow = Date.now;
  const drawn = new Map<number, number>();
  const fill = (array: Uint8Array): Uint8Array => {
    const n = array.byteLength;
    if (n === 16 || n === 48) return array.fill(0);
    if (n !== 24 && n !== 32) throw new Error(`unexpected ${String(n)}-byte randomness request`);
    const i = drawn.get(n) ?? 0;
    drawn.set(n, i + 1);
    array.set(sha256(lp(text('moneta:vectors-v2:random'), uint(n), uint(i))).subarray(0, n));
    return array;
  };
  Object.defineProperty(crypto, 'getRandomValues', { value: fill, configurable: true });
  Date.now = () => T0;
  return () => {
    Reflect.deleteProperty(crypto, 'getRandomValues'); // the prototype's method shows again
    Date.now = realNow;
  };
}

const notUsed = async (): Promise<Uint8Array> => Promise.reject(new Error('not used'));
function fixedKeyStore(secret: Uint8Array): D.DeviceKeyStore {
  const publicKey = async () => D.jwkFromPublicKey(p256.getPublicKey(secret, false));
  const sign = async (data: Uint8Array) => p256.sign(data, secret);
  const securityLevel = () => 'tee' as const;
  return {
    generateSigningKey: publicKey,
    publicKey,
    sign,
    wrap: notUsed,
    unwrap: notUsed,
    securityLevel,
  };
}

async function person(name: string, n: number) {
  const user = { userId: `u_${name}`, serverName: SERVER };
  const keys = B.decodeUserSecrets(lp(fixed(n * 16 + 1), fixed(n * 16 + 2)));
  const store = fixedKeyStore(fixed(n * 16 + 3));
  const deviceId = `01938c2a-0000-7000-8000-00000000000${String(n)}`;
  const dskPub = D.publicKeyFromJwk(await store.publicKey());
  const cert = { ...user, deviceId, dskPub, securityLevel: store.securityLevel(), createdAt: T0 };
  const [umkPub, sk, uekPub] = [keys.umk.publicKey, keys.umk.secretKey, keys.uek.publicKey];
  const uekBindingSig = I.signObject(I.uekBindingCodec, { ...user, uekPub }, sk);
  const certSig = I.signObject(I.deviceCertCodec, cert, sk);
  const fingerprint = base64url(I.umkFingerprint(user, umkPub));
  const json = h({
    userId: user.userId,
    deviceId,
    umkPub,
    dskPub,
    certSig,
    uekBindingSig,
    fingerprint,
  });
  const recipient = { ...user, uekPub, uekBindingSig, umkPub, trust: 'pinned' as const };
  const ctx = { cert, certSig, author: { ...user, umkPub, trust: 'pinned' as const } };
  return { user, keys, recipient, ctx, w: { store, deviceId, user }, json };
}
type Person = Awaited<ReturnType<typeof person>>;

const pack = (r: R.RecordEnvelope) =>
  [r.spaceId, r.recordId, r.epoch, r.schemaVersion, r.authorDeviceId, r.version, r.devSeq]
    .concat(r.format, hex(r.prevHash), hex(r.nonce), hex(r.ciphertext), hex(r.signature))
    .join(' ');
const lastOf = <T>(items: readonly T[]): T => {
  const last = items.at(-1);
  if (last === undefined) throw new Error('empty list');
  return last;
};
const linkOf = (records: R.RecordEnvelope[]) => R.chainLinkOf(lastOf(records));
const after = (record: R.RecordEnvelope) => {
  const l = R.chainLinkOf(record);
  return { devSeq: l.devSeq, prevHash: R.recordHash(l, l.nonce, l.ciphertextHash) };
};
type At = Partial<R.RecordHeader> & { format?: number };

// A record written the way the writer's `standalone` does, without the writer's refusals.
async function raw(by: Person, view: W.KeyringView, payload: unknown, at: At = {}) {
  const { counters, seen, ek } = view;
  const { format = R.RECORD_FORMAT, ...fields } = at;
  const devSeq = counters.devSeq + 1;
  const header = {
    ...{ spaceId: SPACE, recordId: uuidv7(), epoch: view.state.epoch, version: 1, devSeq },
    ...{ schemaVersion: 1, authorDeviceId: by.w.deviceId, prevHash: counters.prevHash, ...fields },
  };
  const own = devSeq > 1 ? { [by.w.deviceId]: devSeq - 1 } : {};
  const keyringHead = R.keyringHeadOf(view.parent);
  const inner = { payload, deleted: false, seen: { ...seen, ...own }, keyringHead };
  if (format === R.RECORD_FORMAT)
    return { inner, record: await R.encryptRecord(header, inner, ek, by.w.store) };
  const aad = R.recordAad(header);
  const { nonce, ciphertext } = seal(ek, pad(text(JSON.stringify(inner))), aad);
  const signature = await by.w.store.sign(R.recordSigningInput(format, aad, nonce, ciphertext));
  return { inner, record: { ...header, format, nonce, ciphertext, signature } };
}

async function keyringFixture(alice: Person, bob: Person, carol: Person) {
  const recipients = [alice, bob, carol].map((p) => p.recipient);
  const start = { devSeq: 0, prevHash: R.GENESIS_PREV_HASH };
  const view = (b: W.BuiltTransition, extra: Partial<W.KeyringView> = {}): W.KeyringView => {
    const base = { spaceId: SPACE, seen: {}, recipients, counters: b.counters, state: b.state };
    return { ...base, ek: b.ek, ...extra, parent: linkOf(b.records) };
  };
  const demote = async (by: Person, v: W.KeyringView, target: I.UserRef) => {
    const payload = { kind: 'membership', action: 'role', ...target, role: 'member' } as const;
    const { record } = await raw(by, v, payload);
    const author = { author: by.user, authorDeviceId: by.w.deviceId, devSeq: record.devSeq };
    return { record, counters: after(record), roleChanges: [{ ...author, payload }] };
  };
  const add = (p: Person, history: W.Add['history']) =>
    ({ ...p.user, role: 'member', history }) as const;
  const space = { spaceId: SPACE, counters: start, seen: {} };
  const g = await W.buildGenesis(alice.w, space, alice.recipient);
  const adds = [add(bob, 'all'), add(carol, 'from-join')];
  const t1 = await W.buildTransition(alice.w, view(g), { adds });
  const t2 = await W.buildTransition(alice.w, view(t1), { removes: [carol.user] });
  const promote = await W.buildRoleChange(alice.w, view(t2), bob.user, 'admin');
  const t3 = promote.transition;
  // The only two admins demote each other at epoch 3; Alice's rotation covers both.
  const bobSeen = { [alice.w.deviceId]: t3.counters.devSeq };
  const bobs = await demote(bob, view(t3, { counters: start, seen: bobSeen }), alice.user);
  const seen = { [bob.w.deviceId]: bobs.record.devSeq };
  const covered = (roleChanges: K.Covered['roleChanges']) => ({ roleChanges, keyShares: [] });
  const mutual = view(t3, { seen, covered: covered(bobs.roleChanges) });
  const alices = await W.buildRoleChange(alice.w, mutual, bob.user, 'member');
  const t4 = alices.transition;
  // Alice, now the last admin, demotes herself; the rotation covering it skips it.
  const self = await demote(alice, view(t4, { seen }), alice.user);
  const rotation = { counters: self.counters, covered: covered(self.roleChanges), seen };
  const t5 = await W.buildTransition(alice.w, view(t4, rotation), {});
  const built = [g, t1, t2, promote.role, t3, bobs, alices.role, t4, self, t5];
  const records = built.flatMap((b) => ('record' in b ? [b.record] : b.records));
  return { records, t5, seen, skipped: [bobs.record.recordId, self.record.recordId] };
}

async function readKeyring(alice: Person, bob: Person, carol: Person) {
  const fixture = await keyringFixture(alice, bob, carol);
  const ctx = (id: string) => (id === bob.w.deviceId ? bob.ctx : alice.ctx);
  const entries = fixture.records.map((record, i) => ({
    ...{ seq: i + 1, record, ctx: ctx(record.authorDeviceId) },
  }));
  const own = { self: alice.user, ownDevices: new Set([alice.w.deviceId]), fullResync: true };
  const uekSecret = alice.keys.uek.secretKey;
  const input = { spaceId: SPACE, entries, uekSecret, isRevokedAbove: () => false, ...own };
  const r = replayKeyring(input);
  const roles = [...lastOf(r.chain).state.members.values()].map((m) => `${m.userId} ${m.role}`);
  const skipped = r.skippedRoleChanges.map((c) => `${c.authorDeviceId} ${String(c.devSeq)}`);
  const sealed = r.chain[1]?.payload.sealed.find((s) => s.userId === carol.user.userId);
  const carols = sealed && K.openBundle(carol.keys.uek.secretKey, SPACE, 1, carol.user, sealed);
  check(carols !== undefined && carols.hk === undefined, 'from-join bundle without HK');
  const chain = r.chain.map((c) => c.record.epoch);
  const replay = { chain, roles, skipped, warnings: r.warnings.map((w) => w.code) };
  return { ...fixture, replay };
}

// Versions 1 and 3 at format 1 around a version 2 at a format this code does not know.
async function dataRecords(alice: Person, t5: W.BuiltTransition, seen: Record<string, number>) {
  const base = { spaceId: SPACE, seen, recipients: [], parent: linkOf(t5.records) };
  let v: W.KeyringView = { ...base, counters: t5.counters, state: t5.state, ek: t5.ek };
  const out: { record: R.RecordEnvelope; inner: string; read: string }[] = [];
  for (const version of [1, 2, 3]) {
    const recordId = '01938c2a-0000-7000-8000-0000000000d1';
    const at = { recordId, version, format: version === 2 ? 2 : 1 };
    const payload = { amount: 125_000 * version, currency: 'VND' };
    const { inner, record } = await raw(alice, v, payload, at);
    const read = R.verifyRecord(record, { ...alice.ctx, canWrite: () => true, keys: [t5.ek] });
    const json = JSON.stringify(inner);
    check(read.status !== 'verified' || JSON.stringify(read.inner) === json, 'data record');
    out.push({ record, inner: json, read: read.status });
    v = { ...v, counters: after(record) };
  }
  return out;
}

function revocationObjects({ user, keys }: Person) {
  const [sk, umkPub, deviceId] = [keys.umk.secretKey, keys.umk.publicKey, D_REVOKED];
  const cutoffs = [
    { spaceId: SPACE, devSeq: 3 },
    { spaceId: SPACE_B, devSeq: 0 },
  ];
  const revocation: V.DeviceRevocation = {
    ...{ ...user, deviceId, reason: 'compromised', revokedAt: T0, cutoffs },
  };
  const sig = I.signObject(V.deviceRevocationCodec, revocation, sk);
  const { index, rejected } = V.buildRevocationIndex(
    user,
    [umkPub],
    [{ revocation, signature: sig }],
  );
  const within = (devSeq: number) =>
    V.withinRevocationCutoff(index, user, SPACE, { authorDeviceId: deviceId, devSeq });
  check(rejected.length === 0 && within(3) && !within(4), 'device_revocation');
  const next = B.decodeUserSecrets(lp(fixed(0x14), fixed(0x15)));
  const [newUmkPub, newUekPub] = [next.umk.publicKey, next.uek.publicKey];
  const rotation = { ...user, oldUmkPub: umkPub, newUmkPub, newUekPub };
  const oldSig = I.signObject(V.umkRotationCodec, rotation, sk);
  const newSig = I.signObject(V.umkRotationCodec, rotation, next.umk.secretKey);
  const verdict = (s: Uint8Array) =>
    V.evaluateUmkRotations({ ...user, umkPub }, newUmkPub, [{ rotation, oldSig, newSig: s }]);
  check(verdict(newSig).status === 'keys_changed', 'umk_rotation');
  check(verdict(oldSig).status === 'blocked', 'umk_rotation needs the new UMK signature');
  return {
    deviceRevocation: {
      ...h({ deviceId, reason: revocation.reason, revokedAt: T0, sig }),
      ...h({ encoded: V.deviceRevocationCodec.encode(revocation) }),
      cutoffs: cutoffs.map((c) => `${c.spaceId} ${String(c.devSeq)}`),
    },
    umkRotation: h({
      ...{ newUmkSeed: fixed(0x14), newUekSecret: fixed(0x15), newUmkPub, newUekPub },
      ...{ encoded: V.umkRotationCodec.encode(rotation), oldSig, newSig },
    }),
  };
}

function keyShare({ user, keys }: Person) {
  const recordId = '01938c2a-0000-7000-8000-0000000000b1';
  const bundles = new Map([
    [0, { ek: fixed(0xa0), hk: fixed(0xa1) }],
    [1, { ek: fixed(0xa2), hk: fixed(0xa3) }],
  ]);
  const userFields = [text(user.userId), text(user.serverName)];
  const info = lp(label('moneta:key-share:v2'), text(SPACE), text(recordId), ...userFields);
  const share = H.encodeShare(bundles);
  const ephemeralSecret = fixed(0x7e);
  const sealed = sealBase(keys.uek.publicKey, info, NO_AAD, share, ephemeralSecret);
  const [enc, ct] = [base64url(sealed.enc), base64url(sealed.ciphertext)];
  const payload = { kind: 'key_share', ...user, enc, ct } as const;
  const opened = H.openKeyShare(keys.uek.secretKey, user, { spaceId: SPACE, recordId, payload });
  check(same(H.encodeShare(opened), share), 'key_share');
  return h({ recordId, ephemeralSecret, info, share, enc: sealed.enc, ct: sealed.ciphertext });
}

// The old device's side is built from link_key: acceptLinkQr draws its own ephemeral.
function deviceLink(alice: Person) {
  const [ephSecretNew, ephSecretOld, secret] = [fixed(0x4e), fixed(0x4f), fixed(0x5e, 16)];
  const [ephPubNew, ephPubOld] = [
    x25519.getPublicKey(ephSecretNew),
    x25519.getPublicKey(ephSecretOld),
  ];
  const qr = { serverName: SERVER, userId: alice.user.userId, ephPubNew, secret };
  const uri = L.encodeLinkQr(qr);
  check(L.encodeLinkQr(L.decodeLinkQr(uri)) === uri, 'link QR');
  const context = [text(SERVER), ephPubNew, ephPubOld];
  const shared = x25519.getSharedSecret(ephSecretOld, ephPubNew);
  const linkKey = hkdf(shared, 'moneta:device-link:v2', { salt: secret, context });
  const newSide = L.completeLinkOffer({ qr, ephSecretNew }, ephPubOld);
  const oldSide = new L.LinkChannel(linkKey, 'old-to-new');
  const sent = [
    { from: oldSide, to: newSide, direction: 'old-to-new', counter: 0, plain: text('keys') },
    { from: oldSide, to: newSide, direction: 'old-to-new', counter: 1, plain: text('done') },
    { from: newSide, to: oldSide, direction: 'new-to-old', counter: 0, plain: text('ack') },
  ];
  const messages = sent.map(({ from, to, direction, counter, plain }) => {
    const sealed = from.seal(plain);
    check(same(to.open(sealed), plain), `link message ${direction} ${String(counter)}`);
    const aad = lp(label('moneta:device-link-msg:v2'), text(direction), uint(counter));
    return h({ direction, counter, aad, plain, sealed });
  });
  const info = lp(label('moneta:device-link:v2'), ...context);
  const inputs = h({ ephSecretNew, ephSecretOld, ephPubOld, secret });
  return { ...inputs, qr: uri, linkKey: h({ info, key: linkKey }), messages };
}

// A create event under EK and an edit of a record under HK (spaces.md: the caller picks the key).
function ephemeral(alice: Person, t5: W.BuiltTransition, recordId: string) {
  const ctx = { spaceId: SPACE, epoch: t5.epoch, fromDeviceId: alice.w.deviceId };
  const until = T0 + 6000;
  const events = [
    { key: 'ek', event: { kind: 'composing', action: 'create', until } },
    { key: 'hk', event: { kind: 'composing', action: 'edit', recordId, until } },
  ] as const;
  const seals = events.map(({ key, event }) => {
    const k = t5[key];
    const plain = text(JSON.stringify(event));
    const sealed = Ep.sealEphemeral(k, ctx, plain);
    check(same(Ep.openEphemeral(k, ctx, sealed), plain), `ephemeral ${key}`);
    const [nonce, ciphertext] = [hex(sealed.nonce), hex(sealed.ciphertext)];
    return { key, plain: hex(plain), padded: hex(pad(plain)), nonce, ciphertext };
  });
  const [aad, ek, hk] = [hex(Ep.ephemeralAad(ctx)), hex(t5.ek), hex(t5.hk)];
  return { epoch: t5.epoch, fromDeviceId: ctx.fromDeviceId, aad, ek, hk, seals };
}

// The session key has the length OPAQUE returns; the nonce is the last 24-byte draw.
function sealedPepper(owner: I.UserRef, pepper: Uint8Array) {
  const sessionKey = fixed(0x3c, E.OPAQUE_SESSION_KEY_LENGTH);
  const sealed = E.sealPepper(sessionKey, pepper, owner);
  check(same(E.openSealedPepper(sessionKey, sealed, owner), pepper), 'sealed_pepper');
  const names = [text(owner.userId), text(owner.serverName)];
  const key = hkdf(sessionKey, 'moneta:escrow-pepper:v2');
  return h({ sessionKey, key, aad: lp(label('moneta:escrow-pepper:v2'), ...names), sealed });
}

async function build() {
  const people = await Promise.all(['alice', 'bob', 'carol'].map((n, i) => person(n, i + 1)));
  const [alice, bob, carol] = people as [Person, Person, Person];
  const { records, t5, seen, replay, skipped } = await readKeyring(alice, bob, carol);
  const data = await dataRecords(alice, t5, seen);
  const first = lastOf(data.slice(0, 1)).record;
  const v1 = R.chainLinkOf(first);
  check(R.verifyStub(R.stubOf(first), alice.ctx).devSeq === v1.devSeq, 'stub');
  const [ikm, sk, me] = [fixed(0x0b), alice.keys.umk.secretKey, alice.user];
  const handle = { ...me, username: 'alice.nguyen', issuedAt: T0 };
  const handleSig = I.signObject(I.handleClaimCodec, handle, sk);
  const umkA = alice.keys.umk.publicKey;
  check(I.verifyObject(I.handleClaimCodec, handle, handleSig, umkA).ok, 'handle claim');
  const party = (p: Person) => ({ ...p.user, umkPub: p.keys.umk.publicKey });
  const cross = S.crossSignVerified(party(bob), sk);
  check(I.verifyObject(I.crossSignCodec, cross.crossSign, cross.signature, umkA).ok, 'cross_sign');
  const [skA, skB, transactionId] = [
    fixed(0x41),
    fixed(0x42),
    '01938c2a-0000-7000-8000-0000000000c1',
  ];
  const [epkA, epkB] = [x25519.getPublicKey(skA), x25519.getPublicKey(skB)];
  const sasIn = { transactionId, epkA, epkB, a: party(alice), b: party(bob) };
  const commitment = S.sasCommitment(transactionId, epkA);
  const sas = S.deriveSas({ ...sasIn, ownSecret: skA });
  check(same(S.deriveSas({ ...sasIn, ownSecret: skB, commitment }), sas), 'sas');
  const info = spaceKeyInfo({ spaceId: SPACE, epoch: 7, ...bob.user });
  const hpkeEph = fixed(0x7d);
  const sealed = sealBase(bob.keys.uek.publicKey, info, NO_AAD, fixed(0x77), hpkeEph);
  const { enc, ciphertext: ct } = sealed;
  check(same(openKey(bob.keys.uek.secretKey, info, enc, ct), fixed(0x77)), 'hpke');
  const [entropy, saltE, pepper] = [fixed(0xe0, 16), fixed(0x5a, 16), fixed(0x6b)];
  const password = 'Mật khẩu ｆｕｌｌ'.normalize('NFD'); // NFKC changes it: freezes the normalisation
  const backupKey = B.deriveBackupKey(entropy);
  const backup = B.sealBackup(backupKey, alice.keys, me);
  check(same(B.openBackup(backupKey, backup, me).umk.secretKey, sk), 'backup');
  const stretched = await E.stretchEscrowPassword(password, saltE);
  const escrowKey = E.deriveEscrowKey(stretched, pepper);
  const escrowBlob = E.sealEscrow(escrowKey, entropy, me);
  const v = E.ESCROW_RECORD_VERSION;
  const restored = await E.restoreEscrow(password, pepper, { v, saltE, escrowBlob }, me);
  check(same(restored, entropy), 'escrow');
  const bundle = K.encodeBundle({ ek: t5.ek, hk: t5.hk });
  const owner = { ...me, deviceId: alice.w.deviceId };
  const spaceKeys = [{ spaceId: SPACE, epoch: t5.epoch, bundle }];
  const pickled = pickle(
    fixed(0x9c),
    { umkSecret: sk, uekSecret: alice.keys.uek.secretKey, spaceKeys },
    owner,
  );
  check(same(unpickle(fixed(0x9c), pickled, owner).spaceKeys[0]?.bundle, bundle), 'pickle');
  const jkt = jwkThumbprint(await alice.w.store.publicKey());
  const nonce = ssoNonceString(SERVER, jkt, fixed(0x99));
  check(checkSsoNonce(nonce, SERVER, jkt, fixed(0x99)), 'sso nonce');
  const claims = {
    htm: 'POST',
    htu: `https://${SERVER}/_moneta/client/v1/sync`,
    accessToken: 'at',
  };
  const proof = await createDpopProof(alice.w.store, claims, new Date(T0));
  check(verifyDpopProof(proof, { ...claims, now: new Date(T0), jkt }).ok, 'dpop proof');
  const verifyQr = { transactionId, ...party(alice), otherUmkPub: party(bob).umkPub };
  const verifyUri = S.encodeVerifyQr({ ...verifyQr, secret: fixed(0x5f, 16) });
  const scanned = S.decodeVerifyQr(verifyUri);
  check(S.encodeVerifyQr(scanned) === verifyUri, 'verify QR');
  check(S.checkVerifyQr(scanned, umkA, party(bob).umkPub).ok, 'verify QR scan');
  const fileCtx = { spaceId: SPACE, recordId: v1.recordId, epoch: t5.epoch, format: 1 };
  const file = F.encryptFile(fixed(0xf1), text('receipt.jpg'), 1);
  const wrapped = F.wrapFileKey(t5.ek, fixed(0xf1), fileCtx);
  const fileKey = F.unwrapFileKey(t5.ek, wrapped, fileCtx);
  check(same(F.decryptFile(fileKey, file, 1), text('receipt.jpg')), 'file');
  const recordHash = R.recordHash(v1, v1.nonce, v1.ciphertextHash);
  return {
    _: 'INVARIANT #8: immutable from the end of Phase 1b. Generated by scripts/vectors-v2.ts.',
    inputs:
      'user n: UMK seed 0xn1 x 32, UEK 0xn2 x 32, DSK (P-256) 0xn3 x 32; certs: tee, T0; handle claim and device_revocation: T0',
    random: `n-byte draw i (n = 24, 32) = SHA-256(lp("moneta:vectors-v2:random", uint(n), uint(i)))[0..n]; 16, 48: zeros; Date.now = T0 = ${String(T0)}`,
    lp: { in: ['', '00', '6d6f6e657461'], out: hex(lp(fixed(0, 0), fixed(0, 1), text('moneta'))) },
    fields: h({
      ...{ uint: uint(258), list: list([text('a'), text('bc')]) },
      ...{ opt: optional(fixed(1, 1)), none: optional(undefined) },
    }),
    pad: h({ in: text('a'), out: pad(text('a')) }),
    hkdf: h({ ikm, ...Object.fromEntries(HKDF.map((l) => [l, hkdf(ikm, l)])) }),
    users: { alice: alice.json, bob: bob.json, carol: carol.json },
    handleClaim: h({ username: handle.username, issuedAt: T0, sig: handleSig }),
    ...revocationObjects(alice),
    crossSign: h({ by: 'alice', of: 'bob', sig: cross.signature }),
    hpke: h({ info, ephemeralSecret: hpkeEph, key: fixed(0x77), enc, ct }),
    keyShare: keyShare(bob),
    backup: h({ entropy, key: backupKey, blob: backup }),
    escrow: Object.assign(h({ v, saltE, pepper, stretched, key: escrowKey, blob: escrowBlob }), {
      password,
    }),
    pickle: h({ key: fixed(0x9c), bundle, blob: pickled }),
    sas: h({
      ...{ secretA: skA, secretB: skB },
      transactionId,
      commitment,
      sas,
      emoji: S.sasEmojiIndices(sas),
      digits: S.sasDigits(sas),
    }),
    verifyQr: h({ secret: fixed(0x5f, 16), uri: verifyUri }),
    deviceLink: deviceLink(alice),
    dpop: { claims, iat: T0 / 1000, proof },
    sso: h({ jkt, random: fixed(0x99), nonce }),
    file: h({ aad: F.fileKeyAad(fileCtx), encNonce: file.nonce, encFile: file.ciphertext }),
    fileKeyWrap: h({ nonce: wrapped.nonce, wrappedFileKey: wrapped.ciphertext }),
    records: {
      layout:
        'spaceId recordId epoch schemaVersion authorDeviceId version devSeq format prevHash nonce ciphertext signature',
      keyring: records.map(pack),
      replay: { ...replay, skippedRecords: skipped },
      data: data.map((d) => pack(d.record)),
      inners: data.map((d) => d.inner),
      reads: data.map((d) => d.read),
      v1: h({ ciphertextHash: v1.ciphertextHash, recordHash }),
    },
    ephemeral: ephemeral(alice, t5, v1.recordId), // its nonce draws follow deviceLink's
    sealedPepper: sealedPepper(me, pepper), // last: keeps every earlier draw in place
  };
}
export type VectorsV2 = Awaited<ReturnType<typeof build>>;

export async function buildVectorsV2(): Promise<VectorsV2> {
  const restore = injectRandomness();
  try {
    return await build();
  } finally {
    restore();
  }
}

export async function writeVectorsV2(): Promise<void> {
  const out = new URL('../test/vectors-v2.json', import.meta.url);
  writeFileSync(out, `${JSON.stringify(await buildVectorsV2())}\n`, { flag: 'wx' });
}
