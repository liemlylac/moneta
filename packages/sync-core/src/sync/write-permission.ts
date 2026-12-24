import * as C from '@moneta/crypto';
import * as S from '@moneta/schema';
import { z } from 'zod';
import { compareCopies } from '../local/ordering.js';
import { replaySpace, type SpaceReplay, type SpaceReplayInput } from './replay.js';

export type FormatHeldReplay = SpaceReplay & { formatHeldEpoch: number | null };

export type WriteRefusalCode =
  | C.WriteBlockCode
  | 'W23'
  | 'replay_held'
  | 'no_applied_state'
  | 'future_epoch'
  | 'no_epoch_key'
  | 'not_member'
  | 'not_room_admin'
  | 'device_revoked';
export type WriteRefusal = {
  code: WriteRefusalCode;
  deviceIds: string[];
  recordIds: string[];
  role?: C.Role;
};
export type WriteNotice = { code: 'W5b' | 'W20' | 'W23'; deviceIds: string[]; recordIds: string[] };
export type WriteDecision = { allowed: boolean; blocks: WriteRefusal[]; badges: WriteNotice[] };

export type DecideWriteInput = {
  spaceId: string;
  entries: readonly C.Held[]; // every held row and stub, as given to the replay
  replay: FormatHeldReplay;
  self: C.UserRef;
  deviceId: string; // the signing device
  epoch: number; // the applied epoch the write builds on; `e` for a transition into `e+1`
  isRevoked: (deviceId: string) => boolean; // verified revocations only
  knownKeys?: ReadonlyMap<number, C.Bundle>;
  recordId?: string; // the write is a new version of this record
  removingUsers?: readonly C.UserRef[]; // the write is a room admin's transition removing these
  heldW12?: boolean;
};

const Input = z.object({
  spaceId: S.KeyringHead.shape.recordId,
  self: S.UserRef,
  deviceId: S.KeyringHead.shape.recordId,
  epoch: z.int().nonnegative(),
  recordId: S.KeyringHead.shape.recordId.optional(),
  removingUsers: z.array(S.UserRef).optional(),
  heldW12: z.boolean().optional(),
});

const linkOf = (h: C.Held) => ('stub' in h ? h.stub : C.chainLinkOf(h.record));
const authorOf = (h: C.Held) => ('stub' in h ? h.author : h.ctx.author);
const isNewer = (h: C.Held) => ('stub' in h ? h.stub : h.record).format > C.RECORD_FORMAT;
const named = (held: C.Held) => {
  const { authorDeviceId, recordId } = linkOf(held);
  return { deviceIds: [authorDeviceId], recordIds: [recordId] };
};
const refusal = (code: WriteRefusalCode): WriteRefusal => ({
  code,
  deviceIds: [],
  recordIds: [],
});

// crypto-spec § Record format: the lowest epoch whose transition a held newer-format record holds.
function formatHold(input: SpaceReplayInput, replay: SpaceReplay): number | null {
  const applied = Math.max(-1, ...(input.applied?.keys() ?? []));
  const chain = [...replay.history.values()];
  const newer = input.entries.filter(isNewer);
  for (const [i, at] of chain.entries()) {
    const before = chain[i - 1];
    const { epoch } = at.state;
    if (epoch <= applied) continue;
    const { seq } = input.entries.find((h) => {
      const link = linkOf(h);
      return !('stub' in h) && C.keyringHeadOf(link).hash === C.keyringHeadOf(at.record).hash;
    }) as C.Held;
    const holds = newer.some((h) => {
      const author = C.memberKey(authorOf(h));
      const role = before?.state.members.get(author)?.role;
      // With no state before it (genesis, a joiner's admission) there is nothing to exit by.
      const exited =
        before !== undefined &&
        (role === undefined || (role !== 'admin' && !at.state.members.has(author)));
      return linkOf(h).epoch === epoch && h.seq < seq && !exited;
    });
    if (holds) return epoch;
  }
  return null;
}

export function replayWithFormatHold(input: SpaceReplayInput): FormatHeldReplay {
  const full = replaySpace(input);
  const formatHeldEpoch = formatHold(input, full);
  if (formatHeldEpoch === null) return { ...full, formatHeldEpoch };
  const below = (h: C.Held) => linkOf(h).epoch < formatHeldEpoch;
  const replay = replaySpace({ ...input, entries: input.entries.filter(below) });
  const records = new Map(replay.records);
  const verdicts = new Map(replay.verdicts);
  for (const held of input.entries.filter((h) => !('stub' in h) && !below(h))) {
    const link = linkOf(held);
    const verdict: C.Verdict = { state: 'pending', reason: 'format_hold' };
    records.set(`${link.recordId}/${String(link.version)}`, verdict);
    verdicts.set(C.keyringHeadOf(link).hash, verdict);
  }
  return { ...replay, records, verdicts, formatHeldEpoch };
}

// A client never writes over a record whose LWW winner, row or stub, is at a newer format.
function newerWinner({ entries, spaceId, recordId }: DecideWriteInput): WriteRefusal[] {
  const copies = entries.filter((h) => {
    const link = linkOf(h);
    return link.spaceId === spaceId && link.recordId === recordId;
  });
  const [first, ...rest] = copies;
  if (!first) return [];
  const top = rest.reduce((a, b) => (compareCopies(linkOf(b), linkOf(a)) > 0 ? b : a), first);
  const winner = copies.find((h) => compareCopies(linkOf(h), linkOf(top)) === 0 && isNewer(h));
  return winner ? [{ code: 'W23', ...named(winner) }] : [];
}

// W23 above the applied epoch, with the W5b exits; revocation alone is none.
function newerAbove(
  input: DecideWriteInput,
  tip: C.AppliedEpoch,
  removals: readonly C.UserRef[],
): WriteRefusal[] {
  const removing = new Set(removals.map(C.memberKey));
  return input.entries.flatMap((h): WriteRefusal[] => {
    if (!isNewer(h) || linkOf(h).epoch <= tip.state.epoch) return [];
    const author = C.memberKey(authorOf(h));
    const role = tip.state.members.get(author)?.role;
    const exited = role === undefined || (role !== 'admin' && removing.has(author));
    return exited ? [] : [{ code: 'W23', ...named(h) }];
  });
}

// Only a room admin's transition earns the removal exits.
function roomAdminRemovals(input: DecideWriteInput, tip: C.AppliedEpoch): readonly C.UserRef[] {
  const role = tip.state.members.get(C.memberKey(input.self))?.role;
  return role === 'admin' ? (input.removingUsers ?? []) : [];
}

function writerRefusals(input: DecideWriteInput, tip: C.AppliedEpoch): WriteRefusal[] {
  const member = tip.state.members.get(C.memberKey(input.self));
  const blocks: WriteRefusal[] = [];
  if (!member) blocks.push(refusal('not_member'));
  if (input.removingUsers?.length && member?.role !== 'admin')
    blocks.push(refusal('not_room_admin'));
  if (input.epoch > tip.state.epoch) blocks.push(refusal('future_epoch'));
  if (!tip.bundle) blocks.push(refusal('no_epoch_key'));
  return blocks;
}

// With no applied state there is nothing to check against: the replay's own forks are passed on.
function unapplied({ replay }: DecideWriteInput): WriteRefusal[] {
  const code = replay.status === 'held' ? 'replay_held' : 'no_applied_state';
  const causes = replay.warnings.flatMap((w): WriteRefusal[] => {
    if (w.code !== 'W16' && w.code !== 'W21' && w.code !== 'W10') return [];
    if (w.code === 'W10' && replay.status !== 'held') return [];
    const { deviceIds, recordIds } = w;
    return [{ code: w.code === 'W10' ? code : w.code, deviceIds, recordIds }];
  });
  return causes.some((c) => c.code === code) ? causes : [refusal(code), ...causes];
}

function keyringEvidence(
  input: DecideWriteInput,
  tip: C.AppliedEpoch,
  removals: readonly C.UserRef[],
): C.WriteInput {
  const { replay } = input;
  const { records, verdicts, skippedRoleChanges, floors } = replay;
  const chain = [...replay.history.values()];
  const warnings = replay.warnings.flatMap((w) =>
    w.code === 'W16' || w.code === 'W21' ? [w] : [],
  );
  return {
    spaceId: input.spaceId,
    entries: input.entries,
    keyring: { chain, records, verdicts, warnings, skippedRoleChanges },
    isRevoked: input.isRevoked,
    epoch: Math.min(input.epoch, tip.state.epoch),
    floors,
    ...(input.knownKeys ? { knownKeys: input.knownKeys } : {}),
    ...(input.heldW12 === undefined ? {} : { heldW12: input.heldW12 }),
    removingUsers: removals,
  };
}

export function decideWrite(input: DecideWriteInput): WriteDecision {
  Input.parse(input);
  const tip = [...input.replay.history.values()].at(-1);
  const newer = input.entries.filter(isNewer).map((h) => ({ code: 'W23' as const, ...named(h) }));
  const blocks = input.isRevoked(input.deviceId) ? [refusal('device_revoked')] : [];
  blocks.push(...newerWinner(input));
  if (!tip) return { allowed: false, blocks: [...blocks, ...unapplied(input)], badges: newer };
  const removals = roomAdminRemovals(input, tip);
  const evidence = keyringEvidence(input, tip, removals);
  blocks.push(...writerRefusals(input, tip), ...newerAbove(input, tip, removals));
  blocks.push(...C.writeBlocks(evidence));
  return { allowed: blocks.length === 0, blocks, badges: [...C.writeBadges(evidence), ...newer] };
}

export type GuardedWrite<T> =
  | { status: 'written'; decision: WriteDecision; value: T }
  | { status: 'blocked'; decision: WriteDecision };

// `sign` is the only place the caller signs: it never runs for a blocked write.
export async function writeIfAllowed<T>(
  input: DecideWriteInput,
  sign: () => Promise<T>,
): Promise<GuardedWrite<T>> {
  const decision = decideWrite(input);
  if (!decision.allowed) return { status: 'blocked', decision };
  return { status: 'written', decision, value: await sign() };
}
