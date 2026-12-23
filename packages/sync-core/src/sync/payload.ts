import * as C from '@moneta/crypto';
import {
  fromBase64url,
  migrate,
  RecordInner,
  RecordPayload,
  SCHEMA_VERSION,
  toBase64url,
} from '@moneta/schema';
import type { AuthenticatedEntry } from '../local/authorship.js';
import type { SpaceKind } from '../local/trust-store.js';

type Kind = RecordPayload['kind'];
type VerifiedInner = Omit<RecordInner, 'payload'> & { payload: RecordPayload | null };

type ReadOptions = Pick<C.VerifyRecordContext, 'canWrite'> & {
  spaceKind: SpaceKind;
  keys?: C.Bundle;
  verdict: C.Verdict | undefined;
  targetKind?: Kind;
  // The author's verified UMK history, current one included.
  trustedUmks: readonly Uint8Array[];
  // A from-join reader never gets keys for epochs before its admission.
  firstReadableEpoch?: number;
};

type PayloadReading =
  | { status: 'verified'; inner: VerifiedInner; keyClass: C.KeyClass }
  | { status: 'invalid'; reason: C.RecordErrorCode }
  | { status: 'newer_format'; format: number }
  | { status: 'superseded' | 'skipped' | 'pending_key' | 'hidden' };

const rules: Record<Kind, readonly [SpaceKind | 'all', readonly C.KeyClass[]]> = {
  transaction: ['ledger', ['ek', 'hk']],
  category: ['ledger', ['ek', 'hk']],
  wallet_meta: ['ledger', ['ek', 'hk']],
  budget: ['ledger', ['ek', 'hk']],
  opening_snapshot: ['ledger', ['ek']],
  balance_adjustment: ['ledger', ['ek']],
  linked_chat: ['ledger', ['ek']],
  message: ['chat', ['ek', 'hk']],
  contact: ['personal', ['ek']],
  cross_sign: ['personal', ['ek']],
  device_revocation: ['personal', ['ek']],
  umk_rotation: ['personal', ['ek']],
  checkpoint: ['all', ['ek']],
  membership: ['all', ['ek']],
  key_share: ['all', ['ek']],
  member_list: ['all', ['ek']],
  epoch: ['all', ['k_pub']],
};
const keyringKinds = new Set<Kind>(['epoch', 'membership', 'member_list', 'key_share']);
const invalid = (reason: C.RecordErrorCode): PayloadReading => ({ status: 'invalid', reason });

// RecordPayload already checked canonical base64url and byte lengths.
const decoded = (value: string) => fromBase64url(value) as Uint8Array;
function validPersonalSignature(
  payload: RecordPayload,
  author: C.RecordAuthor,
  trustedUmks: readonly Uint8Array[],
): boolean {
  const signedByTrusted = <T>(
    codec: Parameters<typeof C.verifyObject<T>>[0],
    object: T,
    sig: Uint8Array,
  ) => trustedUmks.some((umkPub) => C.verifyObject(codec, object, sig, umkPub).ok);
  if (payload.kind === 'cross_sign') {
    const object = { ...payload.object, umkPub: decoded(payload.object.umkPub) };
    const sig = decoded(payload.signature);
    return signedByTrusted(C.crossSignCodec, object, sig);
  }
  if (payload.kind !== 'device_revocation' && payload.kind !== 'umk_rotation') return true;
  const { object } = payload;
  if (object.userId !== author.userId || object.serverName !== author.serverName) return false;
  if (payload.kind === 'device_revocation') {
    const sig = decoded(payload.signature);
    return signedByTrusted(C.deviceRevocationCodec, payload.object, sig);
  }
  const { oldUmkPub, newUmkPub, newUekPub } = payload.object;
  const trusted = trustedUmks.map(toBase64url);
  if (!trusted.includes(oldUmkPub) && !trusted.includes(newUmkPub)) return false;
  const rotation = {
    ...object,
    oldUmkPub: decoded(oldUmkPub),
    newUmkPub: decoded(newUmkPub),
    newUekPub: decoded(newUekPub),
  };
  const { old, new: next } = payload.signatures;
  return (
    C.verifyObject(C.umkRotationCodec, rotation, decoded(old), rotation.oldUmkPub).ok &&
    C.verifyObject(C.umkRotationCodec, rotation, decoded(next), rotation.newUmkPub).ok
  );
}

function allows(kind: Kind, spaceKind: SpaceKind, keyClass: C.KeyClass): boolean {
  const [space, classes] = rules[kind];
  return (space === 'all' || space === spaceKind) && classes.includes(keyClass);
}
// The caller supplies the pinned space kind and authorization for this ordered copy.
export function readPayload(candidate: AuthenticatedEntry, options: ReadOptions): PayloadReading {
  const { entry, ctx } = candidate;
  const { spaceKind, keys, canWrite, verdict, targetKind } = options;
  const { trustedUmks, firstReadableEpoch = 0 } = options;
  if (!('ciphertext' in entry)) return invalid('malformed');
  const trials: [C.KeyClass, Uint8Array][] = [];
  if (keys) trials.push(['ek', keys.ek]);
  if (keys?.hk) trials.push(['hk', keys.hk]);
  const state = verdict?.state;
  let reading;
  try {
    trials.push(['k_pub', C.kPub(entry.spaceId)]);
    reading = C.verifyRecord(entry, { ...ctx, canWrite, keys: trials.map(([, key]) => key) });
  } catch (error) {
    if (!(error instanceof C.RecordError)) throw error;
    if (error.code !== 'bad_ciphertext') return invalid(error.code);
    if (state === 'superseded' || state === 'skipped') return { status: state };
    if (state === 'invalid') return invalid(error.code);
    if (!keys) return { status: entry.epoch < firstReadableEpoch ? 'hidden' : 'pending_key' };
    return keys.hk ? invalid(error.code) : { status: 'hidden' };
  }
  if (reading.status === 'newer_format') return reading;
  const inner = RecordInner.safeParse(reading.inner).data;
  const keyClass = trials[reading.keyIndex]?.[0];
  if (!inner || !keyClass || entry.schemaVersion < 1 || entry.schemaVersion > SCHEMA_VERSION)
    return invalid('bad_payload');
  const migrated = inner.deleted ? null : migrate(inner.payload, entry.schemaVersion);
  const payload = inner.deleted ? null : RecordPayload.safeParse(migrated).data;
  if (inner.deleted) {
    const withdrawal = keyClass === 'ek' && state === 'applied' && verdict?.reason === 'withdrawal';
    const allowed =
      keyClass !== 'k_pub' &&
      (targetKind === undefined
        ? keyClass === 'ek' || spaceKind !== 'personal'
        : keyringKinds.has(targetKind)
          ? withdrawal
          : allows(targetKind, spaceKind, keyClass));
    if (state === 'skipped' && verdict?.reason === 'W22' && keyClass === 'ek')
      return { status: 'skipped' };
    if (!allowed) return invalid('bad_payload');
  } else if (
    !payload ||
    !allows(payload.kind, spaceKind, keyClass) ||
    (keyClass === 'hk' && entry.version === 1) ||
    (payload.kind === 'epoch' && payload.epoch !== entry.epoch) ||
    !validPersonalSignature(payload, ctx.author, trustedUmks)
  )
    return invalid('bad_payload');
  if (state === 'invalid') return invalid('bad_payload');
  if (state === 'superseded' || state === 'skipped') return { status: state };
  const roleChange = payload?.kind === 'membership' && payload.action === 'role';
  if (state === 'pending' && !(roleChange && verdict?.reason === 'awaiting_transition'))
    return { status: 'pending_key' };
  return { status: 'verified', keyClass, inner: { ...inner, payload: payload ?? null } };
}
