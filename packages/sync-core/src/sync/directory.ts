import {
  buildRevocationIndex,
  crossSignCodec,
  deviceCertCodec,
  deviceIdMatches,
  deviceRevocationCodec,
  evaluateUmkRotations,
  uekBindingCodec,
  umkRotationCodec,
  verifyObject,
} from '@moneta/crypto';
import type {
  Pin,
  PinCheck,
  RecordEnvelope,
  RevocationIndex,
  RotationBlock,
  RotationVerdict,
  SignedCert,
  SignedRevocation,
  SignedRotation,
  UserRef,
} from '@moneta/crypto';
import {
  base64urlBytes,
  ContactPayload,
  CrossSign,
  CrossSignPayload,
  DeviceRevocationPayload,
  fromBase64url,
  SignedDeviceCert,
  SignedDeviceHistory,
  SignedDeviceRevocation,
  SignedUekBinding,
  SignedUmkRotation,
  UmkRotationPayload,
} from '@moneta/schema';
import { z } from 'zod';
import { compareCopies } from '../local/ordering.js';
import { TrustStoreError } from '../local/trust-store.js';
import type { HeldRevocation, PinScope, SignedEvidence, TrustStore } from '../local/trust-store.js';
import type { ClientWarning } from '../local/warnings.js';

// `umkPub` is the key the certificate was admitted under.
export type AdmittedCert = SignedCert & { umkPub: Uint8Array };
// Decrypts a stored personal record: undefined once it no longer counts (revoked author), throws
// when the store is corrupt.
export type OpenEvidence = (copy: RecordEnvelope) => Promise<unknown>;

export interface DirectoryContext {
  ownUser: UserRef;
  heldCerts: readonly AdmittedCert[];
  openEvidence: OpenEvidence;
}

export type RejectedKind =
  | ('answer' | 'uek_binding' | 'rotation' | 'revocation' | 'certificate')
  | ('payload' | 'contact' | 'cross_sign');
export type RejectionReason =
  | ('malformed' | 'wrong_user' | 'bad_signature' | 'no_pin' | 'replaced_key')
  | 'device_id_mismatch'
  | ('not_current_key' | 'device_conflict' | 'uek_mismatch' | 'pin_conflict' | 'own_user');
// `index` is the position in the served list or record batch; -1 for a single field.
export type Rejection = { kind: RejectedKind; index: number; reason: RejectionReason };
type Reject = (kind: RejectedKind, index: number, reason: RejectionReason) => void;

export type SealableRecipient = UserRef & { uekPub: Uint8Array };

export interface DirectoryResult {
  recipient: SealableRecipient | undefined;
  certs: AdmittedCert[];
  revocations: RevocationIndex;
  warnings: ClientWarning[];
  rejected: Rejection[];
  trustedRotations: readonly SignedRotation[]; // computed from held evidence alone, so a retry finds them
}

type BlockReason = RotationBlock | 'own_key_changed' | 'unverified_key';
type Verdict = Exclude<RotationVerdict, { status: 'blocked' }> | Blocked;
// `accepted`: held rotations this judgement relied on or that lead into the presented key.
type Judged = Verdict & { accepted: readonly SignedRotation[] };
type Blocked = { status: 'blocked'; reason: BlockReason };
type CurrentKey = { umkPub: Uint8Array; replaced: boolean };

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const equal = (a: Uint8Array, b: Uint8Array) => hex(a) === hex(b);
const sameUser = (a: UserRef, b: UserRef) => a.userId === b.userId && a.serverName === b.serverName;
const scopeOf = (ownUser: UserRef, user: UserRef): PinScope =>
  sameUser(ownUser, user) ? 'own' : 'contact';

function bytes(text: string): Uint8Array {
  const decoded = fromBase64url(text);
  if (!decoded) throw new TrustStoreError('invalid');
  return decoded;
}

const toRotation = ({ object, signatures }: SignedUmkRotation): SignedRotation => ({
  rotation: {
    ...object,
    oldUmkPub: bytes(object.oldUmkPub),
    newUmkPub: bytes(object.newUmkPub),
    newUekPub: bytes(object.newUekPub),
  },
  oldSig: bytes(signatures.old),
  newSig: bytes(signatures.new),
});
const toRevocation = ({ object, signature }: SignedDeviceRevocation): SignedRevocation => ({
  revocation: object,
  signature: bytes(signature),
});

const WireRotation = SignedUmkRotation.transform(toRotation);
const WireRevocation = SignedDeviceRevocation.transform(toRevocation);
const WireCert = SignedDeviceCert.transform(({ object, signature }): SignedCert => ({
  cert: { ...object, dskPub: bytes(object.dskPub) },
  certSig: bytes(signature),
}));
const WireBinding = SignedUekBinding.transform(({ object, signature }) => ({
  binding: { ...object, uekPub: bytes(object.uekPub) },
  signature: bytes(signature),
}));
const Answer = z.object({
  userId: z.string(),
  serverName: z.string(),
  umkPub: base64urlBytes(32),
  uekBinding: z.unknown(),
  devices: z.unknown(),
  histories: z.unknown().optional(),
  revocations: z.unknown(),
  rotations: z.unknown(),
});
// Personal records of other kinds carry no trust and are left alone.
const TrustKind = z.object({
  kind: z.enum(['contact', 'cross_sign', 'device_revocation', 'umk_rotation']),
});
const PersonalPayload = z.discriminatedUnion('kind', [
  ContactPayload,
  CrossSignPayload,
  DeviceRevocationPayload,
  UmkRotationPayload,
]);

// Each entry is judged on its own: one bad entry never hides the others.
function parseEntries<T>(
  served: unknown,
  schema: z.ZodType<T>,
  ownerOf: (entry: T) => UserRef,
  user: UserRef,
  kind: RejectedKind,
  reject: Reject,
): { index: number; entry: T }[] {
  if (!Array.isArray(served)) {
    reject(kind, -1, 'malformed');
    return [];
  }
  return served.flatMap((raw: unknown, index) => {
    const parsed = schema.safeParse(raw);
    if (!parsed.success) reject(kind, index, 'malformed');
    else if (!sameUser(ownerOf(parsed.data), user)) reject(kind, index, 'wrong_user');
    else return [{ index, entry: parsed.data }];
    return [];
  });
}

const rotationVerifies = ({ rotation, oldSig, newSig }: SignedRotation) =>
  verifyObject(umkRotationCodec, rotation, oldSig, rotation.oldUmkPub).ok &&
  verifyObject(umkRotationCodec, rotation, newSig, rotation.newUmkPub).ok;
const revocationVerifies = ({ revocation, signature }: SignedRevocation, umkPub: Uint8Array) =>
  verifyObject(deviceRevocationCodec, revocation, signature, umkPub).ok;
const certVerifies = ({ cert, certSig }: SignedCert, umkPub: Uint8Array) =>
  verifyObject(deviceCertCodec, cert, certSig, umkPub).ok;

function corruptUnless(valid: boolean): void {
  if (!valid) throw new TrustStoreError('invalid');
}

function rotationsOf({ rotations }: SignedEvidence, user: UserRef): SignedRotation[] {
  const held = rotations.filter((s) => sameUser(s.rotation, user));
  held.forEach((s) => {
    corruptUnless(rotationVerifies(s));
  });
  return held;
}

function revocationsOf({ revocations }: SignedEvidence, user: UserRef): HeldRevocation[] {
  const held = revocations.filter((s) => sameUser(s.revocation, user));
  held.forEach((s) => {
    corruptUnless(revocationVerifies(s, s.umkPub));
  });
  return held;
}

const indexOf = (
  user: UserRef,
  held: readonly HeldRevocation[],
  signed: readonly SignedRevocation[] = held,
) =>
  buildRevocationIndex(
    user,
    held.map((s) => s.umkPub),
    signed,
  ).index;

async function requireOwnPin(store: TrustStore, ownUser: UserRef): Promise<Pin> {
  const pin = await store.getPin('own', ownUser);
  if (!pin) throw new TrustStoreError('pin_mismatch');
  return pin;
}

const evidenceId = (copy: RecordEnvelope) => `${copy.spaceId}/${copy.recordId}`;

// `verified`: cross-signed by the own UMK. `recorded`: named by the winners of contact records.
async function readEvidence(
  evidence: readonly RecordEnvelope[],
  open: OpenEvidence,
  ownPin: Pin,
  user: UserRef,
): Promise<{ verified: Set<string>; recorded: Uint8Array[] }> {
  const verified = new Set<string>();
  const contacts = new Map<string, { copy: RecordEnvelope; data: ContactPayload | null }[]>();
  for (const copy of evidence) {
    const payload = await open(copy);
    if (payload === undefined) continue;
    const parsed = PersonalPayload.nullable().safeParse(payload);
    if (!parsed.success) throw new TrustStoreError('invalid');
    const { data } = parsed;
    if (data === null || data.kind === 'contact') {
      const id = evidenceId(copy);
      const [best, ...ties] = contacts.get(id) ?? [];
      const order = best ? compareCopies(copy, best.copy) : 1;
      if (order > 0) contacts.set(id, [{ copy, data }]);
      // Same version and author: nothing tells them apart, so both count.
      else if (best && order === 0) contacts.set(id, [best, ...ties, { copy, data }]);
    } else if (data.kind === 'cross_sign' && sameUser(data.object, user)) {
      const object = { ...data.object, umkPub: bytes(data.object.umkPub) };
      if (verifyObject(crossSignCodec, object, bytes(data.signature), ownPin.umkPub).ok)
        verified.add(hex(object.umkPub));
    }
  }
  const recorded = [...contacts.values()]
    .flat()
    .flatMap(({ data }) => (data && sameUser(data, user) ? [bytes(data.umkPub)] : []));
  return { verified, recorded };
}

// The verified keys nearest to the pin, walking back through held rotations.
function anchorsOf(pinned: Uint8Array, held: readonly SignedRotation[], verified: Set<string>) {
  const seen = new Set<string>();
  let level = [hex(pinned)];
  while (level.length > 0) {
    const anchors = level.filter((key) => verified.has(key));
    if (anchors.length > 0) return anchors;
    level.forEach((key) => seen.add(key));
    level = held
      .filter((s) => level.includes(hex(s.rotation.newUmkPub)))
      .map((s) => hex(s.rotation.oldUmkPub))
      .filter((key) => !seen.has(key));
  }
  return [];
}

function descendantsOf(anchors: string[], held: readonly SignedRotation[]): SignedRotation[] {
  const reached = new Set(anchors);
  // A Set iterates the keys added while it is being walked.
  for (const key of reached)
    for (const { rotation } of held)
      if (hex(rotation.oldUmkPub) === key) reached.add(hex(rotation.newUmkPub));
  return held.filter((s) => reached.has(hex(s.rotation.oldUmkPub)));
}

const leadsTo = (from: Uint8Array, to: Pin, held: readonly SignedRotation[]) =>
  equal(from, to.umkPub) ||
  evaluateUmkRotations({ ...to, umkPub: from }, to.umkPub, descendantsOf([hex(from)], held))
    .status === 'keys_changed';

function judgeKeys(
  scope: PinScope,
  pinned: Pin | undefined,
  presented: Pin,
  held: readonly SignedRotation[],
  { verified, recorded }: { verified: Set<string>; recorded: readonly Uint8Array[] },
): Judged {
  const pin = pinned ?? presented;
  const anchors = anchorsOf(pin.umkPub, held, verified);
  // The user verified another key, maybe on another device: a first-use pin no longer counts.
  const outranked = verified.size > 0 && !verified.has(hex(presented.umkPub));
  // Once any key is verified, the presented one must also follow from every contact record.
  const unrecorded =
    scope === 'contact' &&
    verified.size > 0 &&
    !recorded.every((key) => leadsTo(key, presented, held));
  if (unrecorded || (outranked && (!pinned || anchors.length === 0)))
    return { status: 'blocked', reason: 'unverified_key', accepted: [] };
  const relevant = anchors.length > 0 ? descendantsOf(anchors, held) : held;
  const verdict = evaluateUmkRotations(pin, presented.umkPub, relevant);
  // The own UMK changes through device link or recovery, never on a directory answer.
  if (scope === 'own' && verdict.status === 'keys_changed')
    return { status: 'blocked', reason: 'own_key_changed', accepted: [] };
  if (verdict.status === 'blocked') return { ...verdict, accepted: [] };
  // An anchor on the presented key itself leaves the rotation into it out of `relevant`.
  const intoPresented = (s: SignedRotation) => equal(s.rotation.newUmkPub, presented.umkPub);
  return { ...verdict, accepted: held.filter((s) => relevant.includes(s) || intoPresented(s)) };
}

async function trustState(
  store: TrustStore,
  ownUser: UserRef,
  user: UserRef,
  open: OpenEvidence = () => Promise.resolve(undefined),
) {
  const ownPin = await requireOwnPin(store, ownUser);
  const { evidence } = await store.signed();
  const trusted = await readEvidence(evidence, open, ownPin, user);
  // Read after the slow decryption, the pin last: these decide what is written and sealed.
  const signed = await store.signed();
  const pin = await store.getPin(scopeOf(ownUser, user), user);
  const rotations = rotationsOf(signed, user);
  const replaced = rotations.some((s) => pin && equal(s.rotation.oldUmkPub, pin.umkPub));
  const key: CurrentKey | undefined = pin && { umkPub: pin.umkPub, replaced };
  return { pin, key, rotations, revocations: revocationsOf(signed, user), ...trusted };
}

// Anything new is accepted only under the current pinned UMK, and never once it was rotated away.
function admit(
  key: CurrentKey | undefined,
  verifies: (umkPub: Uint8Array) => boolean,
): { umkPub: Uint8Array } | { refused: RejectionReason } {
  if (!key) return { refused: 'no_pin' };
  if (key.replaced) return { refused: 'replaced_key' };
  return verifies(key.umkPub) ? { umkPub: key.umkPub } : { refused: 'not_current_key' };
}

const sameRevocation = (a: SignedRevocation, b: SignedRevocation) =>
  equal(a.signature, b.signature) &&
  equal(deviceRevocationCodec.encode(a.revocation), deviceRevocationCodec.encode(b.revocation));

// The pin is read right before the write: nothing is admitted under a key no longer held.
async function takeRevocation(
  store: TrustStore,
  ownUser: UserRef,
  signed: SignedRevocation,
  refuse: (reason: RejectionReason) => void,
): Promise<void> {
  const { key, revocations } = await trustState(store, ownUser, signed.revocation);
  if (revocations.some((h) => sameRevocation(h, signed))) return;
  const admission = admit(key, (umkPub) => revocationVerifies(signed, umkPub));
  if ('refused' in admission) refuse(admission.refused);
  else await store.addRevocation(signed, admission.umkPub);
}

// Another writer may move the pin between the read and the write.
function pinMoved(error: unknown): 'changed' {
  if (error instanceof TrustStoreError && error.code === 'pin_mismatch') return 'changed';
  throw error;
}

// The served set must be at least as strict as the held one, whoever signed it.
function omitsRevocation(held: RevocationIndex, served: RevocationIndex): boolean {
  return [...held.devices].some(([deviceId, device]) => {
    const answer = served.devices.get(deviceId);
    if (!answer) return true;
    if (device.reason === 'compromised' && answer.reason !== 'compromised') return true;
    return [...answer.cutoffs].some(([space, devSeq]) => devSeq > (device.cutoffs.get(space) ?? 0));
  });
}

function mergeCerts(
  served: { index: number; entry: SignedCert }[],
  held: readonly AdmittedCert[],
  key: CurrentKey | undefined,
  reject: Reject,
) {
  const certs = new Map(held.map((c) => [c.cert.deviceId, c]));
  const added: AdmittedCert[] = [];
  const present = new Set<string>();
  let conflicting = false;
  for (const { index, entry } of served) {
    if (!deviceIdMatches(entry.cert)) {
      reject('certificate', index, 'device_id_mismatch');
      continue;
    }
    const known = certs.get(entry.cert.deviceId);
    const sameBody =
      known && equal(deviceCertCodec.encode(known.cert), deviceCertCodec.encode(entry.cert));
    if (!(sameBody && equal(known.certSig, entry.certSig))) {
      const admission = admit(key, (umkPub) => certVerifies(entry, umkPub));
      if ('refused' in admission) {
        reject('certificate', index, admission.refused);
        continue;
      }
      if (known && !sameBody) {
        reject('certificate', index, 'device_conflict');
        conflicting = true;
        continue;
      }
      if (!known) {
        const cert = { ...entry, umkPub: admission.umkPub };
        certs.set(entry.cert.deviceId, cert);
        added.push(cert);
      }
    }
    present.add(entry.cert.deviceId);
  }
  const absent = [...certs.keys()].filter((deviceId) => !present.has(deviceId));
  return { certs: [...certs.values()], added, absent, conflicting };
}

function boundUek(
  served: unknown,
  user: UserRef,
  umkPub: Uint8Array,
  held: readonly SignedRotation[],
  reject: Reject,
): Uint8Array | undefined {
  const refuse = (reason: RejectionReason) => {
    reject('uek_binding', -1, reason);
    return undefined;
  };
  const parsed = WireBinding.safeParse(served);
  if (!parsed.success) {
    refuse('malformed');
    return;
  }
  const { binding, signature } = parsed.data;
  if (!sameUser(binding, user)) {
    refuse('wrong_user');
    return;
  }
  if (!verifyObject(uekBindingCodec, binding, signature, umkPub).ok) {
    refuse('not_current_key');
    return;
  }
  const into = held.filter((s) => equal(s.rotation.newUmkPub, umkPub));
  if (into.length > 0 && !into.some((s) => equal(s.rotation.newUekPub, binding.uekPub))) {
    refuse('uek_mismatch');
    return;
  }
  return binding.uekPub;
}

export async function mergeDirectory(
  store: TrustStore,
  context: DirectoryContext,
  user: UserRef,
  served: unknown,
): Promise<DirectoryResult> {
  const rejected: Rejection[] = [];
  const reject: Reject = (kind, index, reason) => rejected.push({ kind, index, reason });
  await requireOwnPin(store, context.ownUser);
  const scope = scopeOf(context.ownUser, user);
  const heldCerts = context.heldCerts.filter((c) => sameUser(c.cert, user));
  heldCerts.forEach((c) => {
    corruptUnless(deviceIdMatches(c.cert) && certVerifies(c, c.umkPub));
  });

  const parsed = Answer.safeParse(served);
  if (!parsed.success || !sameUser(parsed.data, user)) {
    reject('answer', -1, parsed.success ? 'wrong_user' : 'malformed');
    // The held evidence is judged on its own: nothing from the answer is admitted.
    const now = await trustState(store, context.ownUser, user, context.openEvidence);
    const { pin, key, rotations, revocations } = now;
    const trustedRotations =
      pin && !key?.replaced ? judgeKeys(scope, pin, pin, rotations, now).accepted : [];
    const nothing = { recipient: undefined, warnings: [], trustedRotations };
    return { ...nothing, certs: heldCerts, revocations: indexOf(user, revocations), rejected };
  }
  const answer = parsed.data;
  const presented = { ...user, umkPub: bytes(answer.umkPub) };

  // Rotations first: they decide under which key everything else is admitted.
  let badRotation = false;
  const rotationEntries = parseEntries(
    answer.rotations,
    WireRotation,
    (s) => s.rotation,
    user,
    'rotation',
    (...rejection) => {
      badRotation = true;
      reject(...rejection);
    },
  );
  for (const { index, entry } of rotationEntries) {
    if (rotationVerifies(entry)) await store.addRotation(entry);
    else {
      badRotation = true;
      reject('rotation', index, 'bad_signature');
    }
  }
  const state = () => trustState(store, context.ownUser, user, context.openEvidence);
  const before = await state();
  const judged: Judged = badRotation
    ? { status: 'blocked', reason: 'invalid_rotation', accepted: [] }
    : judgeKeys(scope, before.pin, presented, before.rotations, before);
  const bound = (rotations: readonly SignedRotation[], report: Reject) =>
    boundUek(answer.uekBinding, user, presented.umkPub, rotations, report);

  let written: PinCheck | undefined;
  if (judged.status === 'keys_changed' && before.pin)
    written = await store
      .repin(scope, before.pin.umkPub, presented)
      .then(() => 'match' as const, pinMoved);
  if (judged.status === 'unchanged' && !before.pin && bound(before.rotations, () => undefined))
    written = await store.pin(scope, presented);
  if (written === 'changed') reject('answer', -1, 'pin_conflict');

  const revocationEntries = parseEntries(
    answer.revocations,
    WireRevocation,
    (s) => s.revocation,
    user,
    'revocation',
    reject,
  );
  for (const { index, entry } of revocationEntries)
    await takeRevocation(store, context.ownUser, entry, (reason) => {
      reject('revocation', index, reason);
    });

  // Judged again on what is held after every write. Nothing below may await.
  const now = await state();
  const { key, verified, pin: held } = now;
  const uekPub = bound(now.rotations, reject);
  const holds = held !== undefined && equal(held.umkPub, presented.umkPub);
  // A first use is judged as one again, unless another key got pinned meanwhile.
  const kept = before.pin || !holds ? held : undefined;
  const settled = judgeKeys(scope, kept, presented, now.rotations, now);
  // A key that was rotated away and back counts as applied to evaluateUmkRotations.
  const unheld = held ? !holds || key?.replaced === true : uekPub !== undefined;
  let verdict: Verdict = judged;
  if (judged.status !== 'blocked') {
    if (settled.status === 'blocked') verdict = settled;
    else if (unheld) verdict = { status: 'blocked', reason: 'presented_mismatch' };
  }

  const index = indexOf(user, now.revocations);
  const answered = revocationEntries
    .map(({ entry }) => entry)
    .filter((entry) => now.revocations.some((h) => sameRevocation(h, entry)));

  const devices = parseEntries(
    answer.devices,
    WireCert,
    (s) => s.cert,
    user,
    'certificate',
    reject,
  );
  // History proofs are not admitted as live certificates.
  if (answer.histories !== undefined) {
    const histories = parseEntries(
      answer.histories,
      SignedDeviceHistory,
      (s) => s.object.cert,
      user,
      'certificate',
      reject,
    );
    for (const { index, entry } of histories) {
      const cert = { ...entry.object.cert, dskPub: bytes(entry.object.cert.dskPub) };
      if (!deviceIdMatches(cert)) reject('certificate', index, 'device_id_mismatch');
    }
  }
  const { certs, added, absent, conflicting } = mergeCerts(devices, heldCerts, key, reject);
  const outdated =
    omitsRevocation(index, indexOf(user, now.revocations, answered)) ||
    absent.some((deviceId) => !index.devices.has(deviceId)) ||
    conflicting;

  const contact = { userId: user.userId, serverName: user.serverName };
  const warnings: ClientWarning[] = [];
  if (verdict.status === 'keys_changed') warnings.push({ code: 'W1', ...contact });
  if (verdict.status === 'blocked')
    warnings.push({ code: 'W1b', ...contact, reasons: [verdict.reason] });
  if (outdated) warnings.push({ code: 'W2', ...contact });
  if (scope === 'own')
    for (const { cert } of added)
      if (!index.devices.has(cert.deviceId))
        warnings.push({ code: 'W8', deviceId: cert.deviceId, at: cert.createdAt });
  if (scope === 'contact' && key && !verified.has(hex(key.umkPub)))
    warnings.push({ code: 'W11', ...contact });

  const sealable = verdict.status !== 'blocked' && !outdated;
  const recipient = sealable && holds && uekPub ? { ...contact, uekPub } : undefined;
  // Neither a blocked judgement (W1b) nor an answer that left no pin vouches for a rotation.
  const trustedRotations = holds && verdict.status !== 'blocked' ? settled.accepted : [];
  return { recipient, certs, revocations: index, warnings, rejected, trustedRotations };
}

export interface PersonalRecord {
  copy: RecordEnvelope;
  payload: unknown;
}

// Call only with verified personal-space records. It adds trust evidence and never removes any.
export async function ingestPersonal(
  store: TrustStore,
  ownUser: UserRef,
  records: readonly PersonalRecord[],
  // Required to recognize contacts from earlier batches. Without it those deletions fail closed.
  openEvidence?: OpenEvidence,
): Promise<{ rejected: Rejection[] }> {
  const rejected: Rejection[] = [];
  const reject: Reject = (kind, index, reason) => rejected.push({ kind, index, reason });
  const ownPin = await requireOwnPin(store, ownUser);
  const contacts = new Set<string>();
  const parsed = records.flatMap(({ copy, payload }, index) => {
    if (!TrustKind.safeParse(payload).success) return [];
    const result = PersonalPayload.safeParse(payload);
    if (!result.success) reject('payload', index, 'malformed');
    return result.success ? [{ copy, index, data: result.data }] : [];
  });

  for (const { copy, index, data } of parsed) {
    if (data.kind !== 'contact') continue;
    const { userId, serverName, umkPub } = data;
    const subject = CrossSign.safeParse({ userId, serverName, umkPub });
    if (!subject.success) reject('contact', index, 'malformed');
    else if (sameUser(subject.data, ownUser)) reject('contact', index, 'own_user');
    else {
      await store.addEvidence(copy);
      contacts.add(evidenceId(copy));
      const pin = { userId, serverName, umkPub: bytes(umkPub) };
      if ((await store.pin('contact', pin)) === 'changed') reject('contact', index, 'pin_conflict');
    }
  }
  // Verified inner records have a null payload exactly when deleted. Resolve the whole
  // batch first so a deletion can precede its contact, even on replay.
  const deletions = records.filter(({ payload }) => payload === null);
  if (openEvidence && deletions.length) {
    const wanted = new Set(deletions.map(({ copy }) => evidenceId(copy)));
    for (const held of (await store.signed()).evidence) {
      const id = evidenceId(held);
      if (
        wanted.has(id) &&
        !contacts.has(id) &&
        ContactPayload.safeParse(await openEvidence(held)).success
      )
        contacts.add(id);
    }
  }
  for (const { copy } of deletions)
    if (contacts.has(evidenceId(copy))) await store.addEvidence(copy);

  // Rotations before revocations, as for a directory answer.
  for (const { index, data } of parsed) {
    if (data.kind !== 'umk_rotation') continue;
    const signed = toRotation(data);
    if (rotationVerifies(signed)) await store.addRotation(signed);
    else reject('rotation', index, 'bad_signature');
  }
  for (const { index, data } of parsed) {
    if (data.kind !== 'device_revocation') continue;
    const signed = toRevocation(data);
    await takeRevocation(store, ownUser, signed, (reason) => {
      reject('revocation', index, reason);
    });
  }
  for (const { copy, index, data } of parsed) {
    if (data.kind !== 'cross_sign') continue;
    const object = { ...data.object, umkPub: bytes(data.object.umkPub) };
    if (verifyObject(crossSignCodec, object, bytes(data.signature), ownPin.umkPub).ok)
      await store.addEvidence(copy);
    else reject('cross_sign', index, 'not_current_key');
  }
  return { rejected };
}
