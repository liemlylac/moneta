import { signDeviceHistory, deviceHistoryCodec, type SignedHistory } from './device-history.js';
import { list, lp, text, uint } from './encoding.js';
import {
  deviceCertCodec,
  generateUserKeys,
  signObject,
  uekBindingCodec,
  verifyObject,
  type DeviceCert,
  type Pin,
  type UekBinding,
  type UserKeys,
  type UserRef,
} from './identity.js';

export type RevocationReason = 'retired' | 'compromised';
export type RevocationCutoff = { spaceId: string; devSeq: number };

export interface DeviceRevocation extends UserRef {
  deviceId: string;
  reason: RevocationReason;
  revokedAt: number;
  cutoffs: RevocationCutoff[];
}

export interface UmkRotation extends UserRef {
  oldUmkPub: Uint8Array;
  newUmkPub: Uint8Array;
  newUekPub: Uint8Array;
}

export type SignedRevocation = { revocation: DeviceRevocation; signature: Uint8Array };
export type SignedRotation = { rotation: UmkRotation; oldSig: Uint8Array; newSig: Uint8Array };

export class RevocationError extends Error {
  override readonly name = 'RevocationError';
  constructor(readonly code: 'wrong_user' | 'wrong_keys' | 'malformed') {
    super(code);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const REASONS: readonly string[] = ['retired', 'compromised'];

// identity.ts keeps the user_id / server_name rules private; its codec applies them.
const validUser = ({ userId, serverName }: UserRef) =>
  uekBindingCodec.valid({ userId, serverName, uekPub: new Uint8Array(32) });

const sameUser = (a: UserRef, b: UserRef) => a.userId === b.userId && a.serverName === b.serverName;

const equalBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, i) => byte === b[i]);

const validCutoffs = (cutoffs: readonly RevocationCutoff[]) =>
  cutoffs.every((c) => UUID.test(c.spaceId) && Number.isSafeInteger(c.devSeq) && c.devSeq >= 0) &&
  new Set(cutoffs.map((c) => c.spaceId)).size === cutoffs.length;

export const deviceRevocationCodec = {
  label: 'moneta:device-revoke:v2' as const,
  valid: (r: DeviceRevocation) =>
    validUser(r) &&
    UUID.test(r.deviceId) &&
    REASONS.includes(r.reason) &&
    Number.isSafeInteger(r.revokedAt) &&
    r.revokedAt >= 0 &&
    validCutoffs(r.cutoffs),
  encode: (r: DeviceRevocation) =>
    lp(
      text(r.userId),
      text(r.serverName),
      text(r.deviceId),
      text(r.reason),
      uint(r.revokedAt),
      list(r.cutoffs.map((c) => lp(text(c.spaceId), uint(c.devSeq)))),
    ),
};

export const umkRotationCodec = {
  label: 'moneta:umk-rotate:v2' as const,
  valid: (r: UmkRotation) =>
    validUser(r) &&
    r.oldUmkPub.length === 32 &&
    r.newUmkPub.length === 32 &&
    r.newUekPub.length === 32 &&
    !equalBytes(r.oldUmkPub, r.newUmkPub),
  encode: (r: UmkRotation) =>
    lp(text(r.userId), text(r.serverName), r.oldUmkPub, r.newUmkPub, r.newUekPub),
};

export type RevokedDevice = { reason: RevocationReason; cutoffs: ReadonlyMap<string, number> };
export type RevocationIndex = { user: UserRef; devices: ReadonlyMap<string, RevokedDevice> };

type Limits = Map<string, { reason: RevocationReason; cutoffs: Map<string, number> }>;
function mergeRevocation(devices: Limits, revocation: DeviceRevocation) {
  const held = devices.get(revocation.deviceId);
  const incoming = new Map(revocation.cutoffs.map((c) => [c.spaceId, c.devSeq] as const));
  if (held === undefined) {
    devices.set(revocation.deviceId, { reason: revocation.reason, cutoffs: incoming });
    return;
  }
  if (revocation.reason === 'compromised') held.reason = 'compromised';
  for (const [spaceId, devSeq] of held.cutoffs)
    held.cutoffs.set(spaceId, Math.min(devSeq, incoming.get(spaceId) ?? 0));
}

// Several revocations of one device merge to the strictest: a held one is never loosened.
// Callers pass held ∪ directory revocations; the directory-omission check (W2) is a follow-up.
export function buildRevocationIndex(
  user: UserRef,
  umkPubs: readonly Uint8Array[],
  signed: readonly SignedRevocation[],
): { index: RevocationIndex; rejected: SignedRevocation[] } {
  const devices = new Map<string, { reason: RevocationReason; cutoffs: Map<string, number> }>();
  const rejected: SignedRevocation[] = [];
  for (const entry of signed) {
    const { revocation, signature } = entry;
    const verified = umkPubs.some(
      (umkPub) => verifyObject(deviceRevocationCodec, revocation, signature, umkPub).ok,
    );
    if (!verified || !sameUser(revocation, user)) {
      rejected.push(entry);
      continue;
    }
    mergeRevocation(devices, revocation);
  }
  return { index: { user, devices }, rejected };
}

export const isRevoked = (index: RevocationIndex, deviceId: string): boolean =>
  index.devices.has(deviceId);

// false → the record is invalid (`revoked_device`). A space missing from the cutoffs had no
// record from the device as the revoking device saw it.
export function withinRevocationCutoff(
  index: RevocationIndex,
  author: UserRef,
  spaceId: string,
  link: { authorDeviceId: string; devSeq: number },
): boolean {
  if (!sameUser(index.user, author)) throw new RevocationError('wrong_user');
  const revoked = index.devices.get(link.authorDeviceId);
  return revoked === undefined || link.devSeq <= (revoked.cutoffs.get(spaceId) ?? 0);
}

export type SignedCert = { cert: DeviceCert; certSig: Uint8Array };
export type CompromisedRotation = {
  keys: UserKeys;
  signedRotation: SignedRotation;
  uekBinding: UekBinding;
  uekBindingSig: Uint8Array;
  deviceCerts: SignedCert[];
  deviceHistories: SignedHistory[];
  revocations: SignedRevocation[];
};

// crypto-spec § Device revocation, compromised steps 1–2. The new recovery key and the new
// epochs (steps 3–4) are written by the caller with recovery.ts and keyring-writer.ts.
// The device being revoked gets a history certificate and a revocation only if the caller
// includes it in confirmed.
export function rotateCompromised(
  user: Pin,
  oldKeys: UserKeys,
  revokedDeviceId: string,
  remainingDevices: readonly DeviceCert[],
  // Original verified fields and all user-confirmed evidence, excluding disputed identities.
  confirmed: readonly { cert: DeviceCert; revocations: readonly DeviceRevocation[] }[] = [],
): CompromisedRotation {
  const deviceIds = [...remainingDevices, ...confirmed.map((c) => c.cert)].map((c) => c.deviceId);
  const foreign = remainingDevices.some(
    (c) => !sameUser(c, user) || c.deviceId === revokedDeviceId,
  );
  const duplicate = new Set(deviceIds).size !== deviceIds.length;
  if (!validUser(user) || !UUID.test(revokedDeviceId) || foreign || duplicate)
    throw new RevocationError('malformed');
  const histories = confirmed.map(({ cert, revocations }) => {
    const first = revocations[0];
    if (!first || !sameUser(cert, user)) throw new RevocationError('malformed');
    const devices: Limits = new Map();
    let revokedAt = first.revokedAt;
    for (const revocation of revocations) {
      if (!deviceHistoryCodec.valid({ cert, revocation })) throw new RevocationError('malformed');
      mergeRevocation(devices, revocation);
      revokedAt = Math.min(revokedAt, revocation.revokedAt);
    }
    const limits = devices.get(cert.deviceId);
    if (!limits) throw new RevocationError('malformed');
    const cutoffs = Array.from(limits.cutoffs, ([spaceId, devSeq]) => ({ spaceId, devSeq }));
    return { cert, revocation: { ...first, revokedAt, reason: limits.reason, cutoffs } };
  });
  const keys = generateUserKeys();
  const ref = { userId: user.userId, serverName: user.serverName };
  const [newUmkPub, newUekPub] = [keys.umk.publicKey, keys.uek.publicKey];
  const rotation: UmkRotation = { ...ref, oldUmkPub: user.umkPub, newUmkPub, newUekPub };
  const uekBinding: UekBinding = { ...ref, uekPub: newUekPub };
  const oldSig = signObject(umkRotationCodec, rotation, oldKeys.umk.secretKey);
  if (!verifyObject(umkRotationCodec, rotation, oldSig, user.umkPub).ok)
    throw new RevocationError('wrong_keys');
  return {
    keys,
    signedRotation: {
      rotation,
      oldSig,
      newSig: signObject(umkRotationCodec, rotation, keys.umk.secretKey),
    },
    uekBinding,
    uekBindingSig: signObject(uekBindingCodec, uekBinding, keys.umk.secretKey),
    deviceHistories: histories.map((h) => signDeviceHistory(h, keys.umk.secretKey)),
    revocations: histories.map(({ revocation }) => ({
      revocation,
      signature: signObject(deviceRevocationCodec, revocation, keys.umk.secretKey),
    })),
    deviceCerts: remainingDevices.map((cert) => ({
      cert,
      certSig: signObject(deviceCertCodec, cert, keys.umk.secretKey),
    })),
  };
}

export type RotationBlock =
  | 'invalid_rotation'
  | 'conflicting_rotations'
  | 'not_from_pinned'
  | 'presented_mismatch'
  | 'no_valid_rotation';

export type RotationVerdict =
  | { status: 'unchanged' }
  | { status: 'keys_changed'; warning: 'W1'; newUmkPub: Uint8Array; newUekPub: Uint8Array }
  | { status: 'blocked'; warning: 'W1b'; reason: RotationBlock };

const verifiedRotation = ({ rotation, oldSig, newSig }: SignedRotation) =>
  verifyObject(umkRotationCodec, rotation, oldSig, rotation.oldUmkPub).ok &&
  verifyObject(umkRotationCodec, rotation, newSig, rotation.newUmkPub).ok;

// A rotation on the chain that ends at the pinned UMK was accepted earlier.
function alreadyApplied(r: UmkRotation, all: readonly UmkRotation[], pinned: Uint8Array): boolean {
  const seen = new Set<UmkRotation>();
  const reachesPinned = (key: Uint8Array): boolean =>
    equalBytes(key, pinned) ||
    all.some((next) => {
      if (seen.has(next) || !equalBytes(next.oldUmkPub, key)) return false;
      seen.add(next);
      return reachesPinned(next.newUmkPub);
    });
  return reachesPinned(r.newUmkPub);
}

// crypto-spec § Device revocation: exactly one rotation signed by the pinned UMK and by UMK' is a
// notice (W1, contact drops to pinned); anything else blocks sealing to the new UEK (W1b).
export function evaluateUmkRotations(
  pinned: Pin,
  presentedUmkPub: Uint8Array,
  signed: readonly SignedRotation[],
): RotationVerdict {
  const blocked = (reason: RotationBlock) =>
    ({ status: 'blocked', warning: 'W1b', reason }) as const;
  if (signed.some((s) => !sameUser(s.rotation, pinned) || !verifiedRotation(s)))
    return blocked('invalid_rotation');

  const distinct: UmkRotation[] = [];
  for (const { rotation } of signed) {
    const encoded = umkRotationCodec.encode(rotation);
    if (!distinct.some((d) => equalBytes(umkRotationCodec.encode(d), encoded)))
      distinct.push(rotation);
  }
  const [only, ...others] = distinct.filter((r) => !alreadyApplied(r, distinct, pinned.umkPub));
  if (only === undefined)
    return equalBytes(presentedUmkPub, pinned.umkPub)
      ? { status: 'unchanged' }
      : blocked('no_valid_rotation');
  if (others.length > 0) return blocked('conflicting_rotations');
  if (!equalBytes(only.oldUmkPub, pinned.umkPub)) return blocked('not_from_pinned');
  if (!equalBytes(only.newUmkPub, presentedUmkPub)) return blocked('presented_mismatch');
  return {
    status: 'keys_changed',
    warning: 'W1',
    newUmkPub: only.newUmkPub,
    newUekPub: only.newUekPub,
  };
}
