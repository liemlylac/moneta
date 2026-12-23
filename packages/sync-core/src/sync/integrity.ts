import {
  assessSpace,
  keyringHeadOf,
  memberKey,
  purgeFloors,
  RecordError,
  stubsOnTop,
} from '@moneta/crypto';
import type { ChainLink, HeldEntry, RecordInner, UserRef } from '@moneta/crypto';
import { CheckpointPayload, EpochPayload, RecordInner as InnerSchema } from '@moneta/schema';
import { indexLinks } from '../local/chain.js';
import type { ChainConflict } from '../local/chain.js';
import type { ClientWarning } from '../local/warnings.js';

const versionKey = ({ recordId, version }: Pick<ChainLink, 'recordId' | 'version'>) =>
  `${recordId}/${String(version)}`;
const headKey = (head: NonNullable<RecordInner['keyringHead']>) =>
  `${versionKey(head)}/${head.hash}`;

type Openable = HeldEntry & { inner?: RecordInner };

type HeldEvidence = {
  spaceId: string;
  held: readonly Openable[];
  conflicts: readonly ChainConflict[];
};

type Membership = {
  authors: ReadonlyMap<string, UserRef>;
  members: ReadonlySet<string>;
};

// The caller supplies authenticated chain evidence and checkpoints verified under applied keys;
// `authors` names every device in that evidence.
export function assessHeldSpace(
  { spaceId, held, conflicts }: HeldEvidence,
  checkpoints: readonly ChainLink[],
  { authors, members }: Membership,
  revocations: ReadonlySet<string>,
  fullResync: boolean,
) {
  const removed = (deviceId: string) => {
    const user = authors.get(deviceId);
    return user !== undefined && !members.has(memberKey(user));
  };
  const active = (deviceId: string) => !removed(deviceId) && !revocations.has(deviceId);
  const maySupplyFloor = (deviceId: string) => active(deviceId) && authors.has(deviceId);

  const opened = new Map<string, RecordInner>();
  const epochHeads = new Set<string>();
  const entries = held.flatMap<Openable>((entry) => {
    if (entry.link.spaceId !== spaceId) throw new RecordError('malformed');
    if (entry.stub || !entry.inner) return [{ link: entry.link, stub: entry.stub }];
    const inner = InnerSchema.safeParse(entry.inner);
    if (!inner.success) return [{ link: entry.link, stub: false }];
    const key = headKey(keyringHeadOf(entry.link));
    opened.set(key, inner.data);
    if (EpochPayload.safeParse(inner.data.payload).success) epochHeads.add(key);
    return [{ ...entry, inner: inner.data }];
  });
  const onTop = stubsOnTop(entries).filter((stub) => active(stub.authorDeviceId));
  const floors = purgeFloors(
    checkpoints.flatMap((link) => {
      if (link.spaceId !== spaceId) return [];
      const inner = opened.get(headKey(keyringHeadOf(link)));
      const payload = CheckpointPayload.safeParse(inner?.payload);
      if (!payload.success) return [];
      const floors = Object.fromEntries(
        Object.entries(payload.data.floors).filter(([id]) => !removed(id)),
      );
      return [{ authorDeviceId: link.authorDeviceId, floors }];
    }),
    maySupplyFloor,
    onTop,
  );
  const assessment = assessSpace(entries, floors, active);

  type Cause = { recordIds: Set<string>; stubOnTop: boolean };
  const banners = new Map<string, Cause>();
  const badges = new Map<string, Cause>();
  const add = (deviceId: string, badgeOnly: boolean, recordId: string, stubOnTop = false) => {
    const target = badgeOnly ? badges : banners;
    const cause = target.get(deviceId) ?? { recordIds: new Set<string>(), stubOnTop };
    cause.stubOnTop ||= stubOnTop;
    cause.recordIds.add(recordId);
    target.set(deviceId, cause);
  };
  for (const stub of assessment.stubsOnTop) add(stub.authorDeviceId, false, stub.recordId, true);
  for (const stub of assessment.badgedStubs) add(stub.authorDeviceId, true, stub.recordId, true);

  const firstGap = new Map<string, number>();
  for (const { deviceId, from } of assessment.missing)
    if (!firstGap.has(deviceId)) firstGap.set(deviceId, from);

  const missingHeads = new Map<string, NonNullable<RecordInner['keyringHead']>>();
  const inflated = new Set(assessment.inflated.map(versionKey));
  for (const { link, inner } of entries) {
    const { authorDeviceId: deviceId, recordId, devSeq } = link;
    if (inflated.has(versionKey(link))) add(deviceId, removed(deviceId), recordId);
    if (devSeq >= (firstGap.get(deviceId) ?? Infinity)) add(deviceId, removed(deviceId), recordId);
    for (const [target, seen] of Object.entries(inner?.seen ?? {})) {
      if (seen < (firstGap.get(target) ?? Infinity)) continue;
      if (removed(target)) add(target, true, recordId);
      else add(deviceId, removed(deviceId), recordId);
    }
    const head = inner?.keyringHead;
    if (head && (!epochHeads.has(headKey(head)) || inflated.has(versionKey(head)))) {
      missingHeads.set(headKey(head), head);
      add(deviceId, removed(deviceId), recordId);
    }
  }

  const warnings: ClientWarning[] = [];
  const emit = (deviceId: string, { recordIds, stubOnTop }: Cause, badgeOnly: boolean) =>
    warnings.push({
      code: 'W5',
      spaceId,
      deviceIds: [deviceId],
      recordIds: [...recordIds],
      badgeOnly,
      stubOnTop,
    });
  for (const [deviceId, cause] of badges)
    if (!fullResync || !banners.has(deviceId)) emit(deviceId, cause, true);
  if (fullResync) for (const [deviceId, cause] of banners) emit(deviceId, cause, false);
  const equivocation = new Map<string, Set<string>>();
  const local = indexLinks(
    spaceId,
    entries.map(({ link }) => link),
  ).conflicts;
  for (const deviceId of assessment.equivocating) {
    const found = local.filter((conflict) => conflict.deviceId === deviceId);
    const ids = found.flatMap((conflict) => [conflict.held.recordId, conflict.offending.recordId]);
    equivocation.set(deviceId, new Set(ids));
  }
  for (const { deviceId, held: earlier, offending } of conflicts) {
    const ids = equivocation.get(deviceId) ?? new Set<string>();
    equivocation.set(deviceId, ids.add(earlier.recordId).add(offending.recordId));
  }
  for (const [deviceId, ids] of equivocation) {
    const user = authors.get(deviceId);
    if (user === undefined) throw new RecordError('malformed');
    warnings.push({
      code: 'W9',
      spaceId,
      userId: user.userId,
      deviceIds: [deviceId],
      recordIds: [...ids],
    });
  }

  const incomplete = banners.size > 0;
  return {
    ...assessment,
    complete: !incomplete,
    incomplete,
    balancesUnconfirmed: incomplete,
    floors,
    missingKeyringHeads: [...missingHeads.values()],
    equivocating: [...equivocation.keys()],
    warnings,
  };
}
