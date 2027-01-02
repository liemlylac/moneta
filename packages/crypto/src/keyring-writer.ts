import { v7 as uuidv7 } from 'uuid';
import type { DeviceKeyStore } from './device-keystore.js';
import type { UserRef } from './identity.js';
import { generateSpaceKey } from './index.js';
import * as K from './keyring.js';
import * as R from './records.js';

export const KEYRING_SCHEMA_VERSION = 1;

export type KeyringWriteErrorCode =
  | K.TransitionInvalidReason
  | 'missing_recipient'
  | 'not_a_member'
  | 'not_withdrawable'
  | 'from_join_with_remove'
  | 'same_space';

export class KeyringWriteError extends Error {
  override readonly name = 'KeyringWriteError';
  constructor(readonly code: KeyringWriteErrorCode) {
    super(`keyring write refused: ${code}`);
  }
}

export type Writer = { store: DeviceKeyStore; deviceId: string; user: UserRef };
// devSeq: the device's last dev_seq in the space (0 = none); prevHash: that record's record_hash.
export type Counters = { devSeq: number; prevHash: Uint8Array };
export type SpaceWrite = { spaceId: string; counters: Counters; seen: Record<string, number> };
export type KeyringView = SpaceWrite & {
  state: K.KeyringState; // applied state at e
  parent: R.ChainLink; // applied epoch record of e
  ek: Uint8Array; // EK_e
  recipients: readonly K.BundleRecipient[];
  covered?: K.Covered; // the role changes and key_shares at e that `seen` covers
};
export type Add = UserRef & { role: K.Role; history: 'all' | 'from-join' };
export type KeyringChange = { adds?: readonly Add[]; removes?: readonly UserRef[] };
export type Built = { records: R.RecordEnvelope[]; counters: Counters };
export type BuiltTransition = Built & {
  epoch: number;
  ek: Uint8Array;
  hk: Uint8Array;
  state: K.KeyringState;
};

export type WithdrawalRetry = {
  ctx: Omit<R.VerifyRecordContext, 'keys'>;
  priorEk: Uint8Array;
  receipt: { outcome: 'refused_stub'; seq: number };
};

type Planned = { header: R.RecordHeader; payload: unknown; key: Uint8Array; deleted?: boolean };

const NONE: K.Covered = { roleChanges: [], keyShares: [] };
const membership = (
  action: K.MembershipPayload['action'],
  { userId, serverName }: UserRef,
  role: K.Role,
  historyFrom?: number,
): K.MembershipPayload => ({
  kind: 'membership',
  ...{ action, userId, serverName, role },
  ...(historyFrom === undefined ? {} : { historyFrom }),
});

function headers(writer: Writer, space: SpaceWrite, epoch: number, n: number): R.RecordHeader[] {
  const { spaceId, counters } = space;
  return Array.from({ length: n }, (_, i) => ({
    ...{ spaceId, epoch, schemaVersion: KEYRING_SCHEMA_VERSION, version: 1, recordId: uuidv7() },
    ...{ authorDeviceId: writer.deviceId, devSeq: counters.devSeq + 1 + i },
    prevHash: R.GENESIS_PREV_HASH, // set by encryptChain once the previous record is signed
  }));
}

async function encryptChain(
  writer: Writer,
  space: SpaceWrite,
  keyringHead: R.KeyringHead | null,
  planned: readonly Planned[],
): Promise<Built> {
  let counters = space.counters;
  const records: R.RecordEnvelope[] = [];
  for (const { header, payload, key, deleted = false } of planned) {
    const own = header.devSeq > 1 ? { [writer.deviceId]: header.devSeq - 1 } : {};
    const inner = { payload, deleted, seen: { ...space.seen, ...own }, keyringHead };
    const sealed = { ...header, prevHash: counters.prevHash };
    const record = await R.encryptRecord(sealed, inner, key, writer.store);
    const link = R.chainLinkOf(record);
    const prevHash = R.recordHash(link, link.nonce, link.ciphertextHash);
    counters = { devSeq: link.devSeq, prevHash };
    records.push(record);
  }
  return { records, counters };
}

type Base = Omit<KeyringView, 'parent' | 'ek'> & { parent: R.ChainLink | null };
export type StandaloneView = Omit<KeyringView, 'recipients' | 'covered'>;

// Builds, then judges its own batch with P1b-08's validators before signing anything.
async function buildEpoch(
  writer: Writer,
  base: Base,
  changes: K.MembershipPayload[],
): Promise<BuiltTransition> {
  const epoch = base.state.epoch + 1;
  const covered = base.covered ?? NONE;
  const [ek, hk] = [generateSpaceKey(), generateSpaceKey()];
  const next = [...K.stateAtNext(base.state, changes, covered).state.members.values()];
  const recipients = new Map(base.recipients.map((r) => [K.memberKey(r), r]));
  const sealed = next.map(({ userId, serverName, role, historyFrom }) => {
    const recipient = recipients.get(K.memberKey({ userId, serverName }));
    if (recipient === undefined) throw new KeyringWriteError('missing_recipient');
    // INVARIANT #14: no HK for a from-join member.
    const bundle = historyFrom === undefined ? { ek, hk } : { ek };
    return { userId, serverName, role, ...K.sealBundle(recipient, base.spaceId, epoch, bundle) };
  });

  const body: (K.MembershipPayload | K.MemberListPayload)[] = [...changes];
  if (changes.some((c) => c.action === 'add')) body.push({ kind: 'member_list', members: next });
  const hs = headers(writer, base, epoch, body.length + 1);
  const records = body.map((payload, i) => ({ header: hs[i] as R.RecordHeader, payload, key: ek }));
  const keyringHead = base.parent === null ? null : R.keyringHeadOf(base.parent);
  const epochRecord: K.EpochRecord = {
    header: hs[body.length] as R.RecordHeader,
    payload: { kind: 'epoch', epoch, sealed },
    key: K.kPub(base.spaceId),
    keyringHead,
  };
  const t = { author: writer.user, ek, records, epochRecord, covered };
  const verdict =
    base.parent === null ? K.validateGenesis(t) : K.validateTransition(base.state, base.parent, t);
  if (!verdict.valid) throw new KeyringWriteError(verdict.reason);

  const built = await encryptChain(writer, base, keyringHead, [...records, epochRecord]);
  return { ...built, epoch, ek, hk, state: verdict.state };
}

export async function buildGenesis(writer: Writer, space: SpaceWrite, self: K.BundleRecipient) {
  const base = { ...space, state: K.emptyKeyringState(), parent: null, recipients: [self] };
  return buildEpoch(writer, base, [membership('add', writer.user, 'admin')]);
}

// A remove carries the target's role at e and no historyFrom (P1b-08 Open question 1).
function removal(state: K.KeyringState, user: UserRef, code: KeyringWriteErrorCode) {
  const current = state.members.get(K.memberKey(user));
  if (current === undefined) throw new KeyringWriteError(code);
  return membership('remove', user, current.role);
}

export async function buildTransition(writer: Writer, view: KeyringView, change: KeyringChange) {
  if (
    (change.adds ?? []).some((add) => add.history === 'from-join') &&
    (change.removes?.length ?? 0) > 0
  )
    throw new KeyringWriteError('from_join_with_remove');
  const from = view.state.epoch + 1; // spaces.md § History visibility: historyFrom = e+1
  const adds = (change.adds ?? []).map((a) =>
    membership('add', a, a.role, a.history === 'from-join' ? from : undefined),
  );
  const removes = (change.removes ?? []).map((u) => removal(view.state, u, 'remove_non_member'));
  return buildEpoch(writer, view, [...adds, ...removes]);
}

function standalone(writer: Writer, view: StandaloneView, payload: K.MembershipPayload) {
  const [header] = headers(writer, view, view.state.epoch, 1) as [R.RecordHeader];
  return encryptChain(writer, view, R.keyringHeadOf(view.parent), [
    { header, payload, key: view.ek },
  ]);
}

export async function buildRoleChange(
  writer: Writer,
  view: KeyringView,
  target: UserRef,
  role: K.Role,
): Promise<{ role: Built; transition: BuiltTransition }> {
  const author = view.state.members.get(K.memberKey(writer.user));
  if (author?.role !== 'admin') throw new KeyringWriteError('author_not_admin');
  if (!view.state.members.has(K.memberKey(target))) throw new KeyringWriteError('not_a_member');
  const payload = membership('role', target, role);
  const devSeq = view.counters.devSeq + 1;
  const mine = { author: writer.user, authorDeviceId: writer.deviceId, devSeq, payload };
  const prior = view.covered ?? NONE;
  const covered = { ...prior, roleChanges: [...prior.roleChanges, mine] };
  if (K.stateAtNext(view.state, [], covered).skipped.includes(mine))
    throw new KeyringWriteError('no_admin');

  const record = await standalone(writer, view, payload);
  const rotation = { ...view, counters: record.counters, covered };
  return { role: record, transition: await buildEpoch(writer, rotation, []) };
}

export async function buildLeave(writer: Writer, view: StandaloneView): Promise<Built> {
  return standalone(writer, view, removal(view.state, writer.user, 'not_a_member'));
}

// crypto-spec § Keyring and epochs: version 2 deletion from the version-1 copy's device.
export async function buildWithdrawal(
  writer: Writer,
  view: Pick<KeyringView, 'spaceId' | 'counters' | 'seen' | 'parent' | 'ek'>,
  record: R.RecordEnvelope,
  retry?: WithdrawalRetry,
): Promise<Built> {
  const ours = record.authorDeviceId === writer.deviceId && record.spaceId === view.spaceId;
  if (!Number.isSafeInteger(record.version) || record.version < 1 || !ours)
    throw new KeyringWriteError('not_withdrawable');
  if (record.version === 1) {
    if (retry !== undefined) throw new KeyringWriteError('not_withdrawable');
  } else {
    if (
      !retry ||
      (retry.receipt.outcome as string) !== 'refused_stub' ||
      !Number.isSafeInteger(retry.receipt.seq) ||
      retry.receipt.seq < 1 ||
      view.parent.epoch <= record.epoch ||
      record.version === R.MAX_VERSION
    )
      throw new KeyringWriteError('not_withdrawable');
    try {
      const opened = R.verifyRecord(record, { ...retry.ctx, keys: [retry.priorEk] });
      if (
        opened.status !== 'verified' ||
        !opened.inner.deleted ||
        opened.inner.payload !== null ||
        retry.ctx.author.userId !== writer.user.userId ||
        retry.ctx.author.serverName !== writer.user.serverName
      )
        throw new KeyringWriteError('not_withdrawable');
    } catch (e) {
      if (e instanceof KeyringWriteError) throw e;
      if (e instanceof R.RecordError) throw new KeyringWriteError('not_withdrawable');
      throw e;
    }
  }
  const [fresh] = headers(writer, view, view.parent.epoch, 1) as [R.RecordHeader];
  const { recordId, schemaVersion } = record;
  const header = { ...fresh, recordId, schemaVersion, version: record.version + 1 };
  return encryptChain(writer, view, R.keyringHeadOf(view.parent), [
    { header, payload: null, key: view.ek, deleted: true },
  ]);
}

// crypto-spec § Other keyring rules: a linked chat gets the same change in the same operation.
export async function buildLinkedTransitions(
  writer: Writer,
  wallet: KeyringView,
  chat: KeyringView,
  change: KeyringChange,
): Promise<{ wallet: BuiltTransition; chat: BuiltTransition }> {
  if (wallet.spaceId === chat.spaceId) throw new KeyringWriteError('same_space');
  return {
    wallet: await buildTransition(writer, wallet, change),
    chat: await buildTransition(writer, chat, change),
  };
}
