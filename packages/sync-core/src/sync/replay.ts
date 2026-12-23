import * as C from '@moneta/crypto';
import * as S from '@moneta/schema';
import { z } from 'zod';
import type { ClientWarning } from '../local/warnings.js';

export type SpaceReplayInput = Omit<C.ReplayInput, 'floors'> & {
  serverMembers?: readonly C.UserRef[]; // hint, W4 only
};
// Nothing is persisted here: the caller commits history and pins after its W23 holds.
export type SpaceReplay = {
  status: 'published' | 'pending' | 'held';
  history: Map<number, C.AppliedEpoch>;
  pins: Map<number, C.KeyringHead>;
  records: Map<string, C.Verdict>;
  warnings: ClientWarning[];
  skippedRoleChanges: C.ReplayResult['skippedRoleChanges'];
  floors: C.DevSeqMap;
};

const Input = z.object({
  spaceId: S.KeyringHead.shape.recordId,
  self: S.UserRef,
  serverMembers: z.array(S.UserRef).optional(),
});
const KEYRING_KINDS = new Set<unknown>(['membership', 'epoch', 'key_share', 'member_list']);

const isRow = (h: C.Held): h is C.HeldRow => !('stub' in h);
const linkOf = (h: C.Held) => (isRow(h) ? C.chainLinkOf(h.record) : h.stub);
const authorsOf = (entries: readonly C.Held[]) =>
  new Map(entries.map((h) => [linkOf(h).authorDeviceId, isRow(h) ? h.ctx.author : h.author]));
const sameAdmission = (a: C.AppliedEpoch, b?: C.AppliedEpoch) => {
  const print = ({ record, state }: C.AppliedEpoch) => {
    const members = [...state.members].map(([k, m]) => [k, m.role, m.historyFrom ?? null]);
    return JSON.stringify([C.keyringHeadOf(record).hash, members.sort()]);
  };
  return b !== undefined && print(a) === print(b);
};

function open(row: C.HeldRow, keys: Uint8Array[]) {
  try {
    const read = C.verifyRecord(row.record, { ...row.ctx, canWrite: () => true, keys });
    return read.status === 'verified' ? read.inner : undefined;
  } catch (e) {
    if (e instanceof C.RecordError && ['bad_ciphertext', 'bad_payload'].includes(e.code)) return;
    throw e;
  }
}

// crypto-spec § Integrity rule 7: only checkpoints under applied keys, from active devices.
function floorsFrom(input: C.ReplayInput, chain: C.AppliedEpoch[], floors: C.DevSeqMap) {
  const authors = authorsOf(input.entries);
  const members = chain.at(-1)?.state.members;
  const active = (deviceId: string) => {
    const user = authors.get(deviceId);
    if (!user || !members?.has(C.memberKey(user))) return false;
    return !input.isRevokedAbove(deviceId, Number.MAX_SAFE_INTEGER);
  };
  const keys = new Map<number, C.Bundle | undefined>(
    [...(input.applied?.keys() ?? [])].map((e) => [e, input.knownKeys?.get(e)]),
  );
  for (const c of chain) keys.set(c.state.epoch, c.bundle);
  const checkpoints = input.entries.filter(isRow).flatMap((row) => {
    const ek = keys.get(row.record.epoch)?.ek;
    const payload = S.CheckpointPayload.safeParse(ek && open(row, [ek])?.payload);
    const { authorDeviceId } = row.record;
    return payload.success ? [{ authorDeviceId, floors: payload.data.floors }] : [];
  });
  const accounted = input.entries.map((h) => ({ link: linkOf(h), stub: !isRow(h) }));
  const onTop = C.stubsOnTop(accounted, floors).filter((s) => active(s.authorDeviceId));
  return C.purgeFloors(checkpoints, active, onTop);
}

// An admitting transition's wrong member_list is W17 as well as W10.
function withW17(result: C.JoinResult): C.JoinWarning[] {
  return result.warnings.flatMap((w) => {
    const reason = result.records.get(`${String(w.recordIds[0])}/1`)?.reason;
    const lie = w.code === 'W10' && reason === 'member_list_mismatch';
    return lie ? [w, { ...w, code: 'W17' as const }] : [w];
  });
}

function converge(input: C.ReplayInput, replay: (i: C.ReplayInput) => C.JoinResult) {
  const floors: Record<string, number> = {};
  for (;;) {
    const result = replay({ ...input, floors });
    const next = Object.entries(floorsFrom(input, result.chain, floors));
    const grown = next.filter(([deviceId, n]) => n > (floors[deviceId] ?? 0));
    if (grown.length === 0) return { ...result, warnings: withW17(result), floors };
    Object.assign(floors, Object.fromEntries(grown));
  }
}

// Only after a verified admission: shares from a device of an admin at the share's epoch.
function openShares(input: C.ReplayInput, chain: C.AppliedEpoch[]) {
  const keys = new Map<number, C.Bundle>();
  const warnings: C.JoinWarning[] = [];
  for (const row of input.entries.filter(isRow)) {
    const { spaceId, recordId, epoch, version, authorDeviceId } = row.record;
    const at = chain.find((c) => c.state.epoch === epoch);
    if (version !== 1 || !at?.bundle) continue;
    if (at.state.members.get(C.memberKey(row.ctx.author))?.role !== 'admin') continue;
    const share = S.KeySharePayload.safeParse(open(row, [at.bundle.ek])?.payload);
    if (!share.success || C.memberKey(share.data) !== C.memberKey(input.self)) continue;
    try {
      const record = { spaceId, recordId, payload: share.data };
      for (const [e, bundle] of C.openKeyShare(input.uekSecret, input.self, record))
        keys.set(e, bundle);
    } catch (e) {
      const bad = [C.HistoryError, C.HpkeError, C.KeyringError].some((type) => e instanceof type);
      if (!bad) throw e;
      warnings.push({ code: 'W10', deviceIds: [authorDeviceId], recordIds: [recordId] });
    }
  }
  return { keys, warnings };
}

// crypto-spec § Genesis; from-join and `all` joiners: § Epoch transitions.
function select(input: C.ReplayInput) {
  const created = input.entries.filter(isRow).some((row) => {
    const own = C.memberKey(row.ctx.author) === C.memberKey(input.self);
    return own && row.record.epoch === 0 && open(row, [C.kPub(input.spaceId)]) !== undefined;
  });
  const genesis = converge(input, C.replayKeyring);
  if (genesis.chain.length > 0 || created) return genesis;
  const joined = converge(input, C.admitJoiner);
  const admitted = joined.chain[0];
  if (!admitted) return joined;
  const all = admitted.state.members.get(C.memberKey(input.self))?.historyFrom === undefined;
  const shares = openShares(input, joined.chain);
  const bad = shares.warnings;
  if (shares.keys.size === 0 && !all) return { ...joined, warnings: [...joined.warnings, ...bad] };
  const knownKeys = new Map([...shares.keys, ...(input.knownKeys ?? [])]);
  const full = converge({ ...input, knownKeys }, C.replayKeyring);
  const same = full.chain.find((c) => c.state.epoch === admitted.state.epoch);
  if (sameAdmission(admitted, same)) return { ...full, warnings: [...full.warnings, ...bad] };
  if (!all) return { ...joined, warnings: [...joined.warnings, ...bad] };
  const { recordId, version, authorDeviceId: deviceId } = admitted.record;
  const verdict: C.Verdict = { state: 'pending', reason: 'awaiting_history_keys' };
  const records = new Map([[`${recordId}/${String(version)}`, verdict]]);
  const warnings = [...full.warnings, ...bad];
  if (input.fullResync) warnings.push({ code: 'W5', deviceIds: [deviceId], recordIds: [recordId] });
  return { ...full, chain: [], skippedRoleChanges: [], records, warnings };
}

// The strict schemas must agree with what crypto applied, or nothing is published.
function strict(input: C.ReplayInput, result: C.JoinResult): boolean {
  return input.entries.filter(isRow).every((row) => {
    const { recordId, version, epoch } = row.record;
    const verdict = result.records.get(`${recordId}/${String(version)}`);
    const skippedRole = verdict?.state === 'skipped' && verdict.reason === undefined;
    if (verdict?.state !== 'applied' && !skippedRole) return true;
    const bundle = result.chain.find((c) => c.state.epoch === epoch)?.bundle;
    const keys = [C.kPub(input.spaceId), bundle?.ek, bundle?.hk].filter((k) => k !== undefined);
    const inner = open(row, keys);
    const kind = (inner?.payload as { kind?: unknown } | null | undefined)?.kind;
    if (!KEYRING_KINDS.has(kind)) return true;
    return (
      S.RecordInner.safeParse(inner).success && S.KeyringPayload.safeParse(inner?.payload).success
    );
  });
}

function attribute(input: C.ReplayInput, result: C.JoinResult, w: C.JoinWarning): ClientWarning[] {
  const { code, deviceIds, recordIds } = w;
  const base = { spaceId: input.spaceId, deviceIds, recordIds };
  if (code === 'W5') return [{ ...base, code, badgeOnly: false, stubOnTop: false }];
  if (code === 'W9') {
    const userId = authorsOf(input.entries).get(deviceIds[0] as string)?.userId as string;
    return [{ ...base, code, userId }];
  }
  if (code === 'W20') {
    // Blocks only while the skipped `epoch` record leaves out an applied member.
    const causeRecordId = recordIds[1] as string;
    const cause = input.entries.filter(isRow).find((r) => r.record.recordId === causeRecordId);
    const epoch = S.EpochPayload.safeParse(cause && open(cause, [C.kPub(input.spaceId)])?.payload);
    const sealed = new Set(epoch.data?.sealed.map(C.memberKey));
    const members = [...(result.chain.at(-1)?.state.members.keys() ?? [])];
    return [{ ...base, code, causeRecordId, badgeOnly: members.every((m) => sealed.has(m)) }];
  }
  return [{ ...base, code }];
}

function hint(spaceId: string, signed: C.AppliedEpoch, served: readonly C.UserRef[]) {
  const listed = new Set(served.map(C.memberKey));
  const members = [...signed.state.members.values()];
  const unsigned = served.filter((u) => !signed.state.members.has(C.memberKey(u)));
  const unlisted = members.filter((u) => !listed.has(C.memberKey(u)));
  if (unsigned.length + unlisted.length === 0) return [];
  const unsignedUserIds = unsigned.map((u) => u.userId);
  const unlistedUserIds = unlisted.map((u) => u.userId);
  return [{ code: 'W4' as const, spaceId, unsignedUserIds, unlistedUserIds }];
}

export function replaySpace({ serverMembers, ...input }: SpaceReplayInput): SpaceReplay {
  Input.parse({ spaceId: input.spaceId, self: input.self, serverMembers });
  const result = select(input);
  const pins = new Map(input.applied);
  const none = { history: new Map(), records: new Map(), warnings: [], skippedRoleChanges: [] };
  if (!strict(input, result)) return { ...none, status: 'held', pins, floors: {} };
  for (const c of result.chain) pins.set(c.state.epoch, C.keyringHeadOf(c.record));
  const tip = result.chain.at(-1);
  const warnings = result.warnings.flatMap((w) => attribute(input, result, w));
  if (tip && serverMembers) warnings.push(...hint(input.spaceId, tip, serverMembers));
  const history = new Map(result.chain.map((c) => [c.state.epoch, c]));
  const { records, skippedRoleChanges, floors } = result;
  const status = tip ? 'published' : 'pending';
  return { status, history, pins, records, warnings, skippedRoleChanges, floors };
}
