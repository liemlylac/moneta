import * as C from '@moneta/crypto';
import * as S from '@moneta/schema';
import { z } from 'zod';
import type { ClientWarning } from '../local/warnings.js';

export type SpaceReplayInput = Omit<C.ReplayInput, 'floors'> & {
  serverMembers?: readonly unknown[]; // hint, W4 only
};
// Nothing is persisted here: the caller commits history and pins after its W23 holds.
export type SpaceReplay = {
  status: 'published' | 'pending' | 'held';
  history: Map<number, C.AppliedEpoch>;
  pins: Map<number, C.KeyringHead>;
  records: Map<string, C.Verdict>;
  verdicts: Map<string, C.Verdict>; // key: record_hash
  warnings: ClientWarning[];
  skippedRoleChanges: C.ReplayResult['skippedRoleChanges'];
  floors: C.DevSeqMap;
};

const Input = z.object({
  spaceId: S.KeyringHead.shape.recordId,
  self: S.UserRef,
  serverMembers: z.array(z.unknown()).optional(),
});
const KEYRING_KINDS = new Set<unknown>(['membership', 'epoch', 'key_share', 'member_list']);

const isRow = (h: C.Held): h is C.HeldRow => !('stub' in h);
const linkOf = (h: C.Held) => (isRow(h) ? C.chainLinkOf(h.record) : h.stub);
const authorOf = (h: C.Held) => (isRow(h) ? h.ctx.author : h.author);
const authorsOf = (entries: readonly C.Held[]) =>
  new Map(entries.map((h) => [linkOf(h).authorDeviceId, authorOf(h)]));
const hashOf = (link: C.ChainLink) => C.keyringHeadOf(link).hash;
const rowHash = (row: C.HeldRow) => hashOf(C.chainLinkOf(row.record));
const lost = (v?: C.Verdict) => v?.state === 'skipped' || v?.state === 'superseded';
const keysOf = (b?: C.Bundle) => (b ? [b.ek, b.hk].filter((k) => k !== undefined) : []);
const kindOf = (inner?: C.RecordInner) =>
  (inner?.payload as { kind?: unknown } | null | undefined)?.kind;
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
function withW17(input: C.ReplayInput, result: C.JoinResult): C.JoinWarning[] {
  return result.warnings.flatMap((w) => {
    const named = input.entries.filter(isRow).filter(({ record }) => {
      const { recordId, version, authorDeviceId } = record;
      return recordId === w.recordIds[0] && version === 1 && authorDeviceId === w.deviceIds[0];
    });
    const listLie = named.some(
      (row) => result.verdicts.get(rowHash(row))?.reason === 'member_list_mismatch',
    );
    const lie = w.code === 'W10' && listLie;
    return lie ? [w, { ...w, code: 'W17' as const }] : [w];
  });
}

function converge(input: C.ReplayInput, replay: (i: C.ReplayInput) => C.JoinResult) {
  const floors: Record<string, number> = {};
  for (;;) {
    const result = replay({ ...input, floors });
    const next = Object.entries(floorsFrom(input, result.chain, floors));
    const grown = next.filter(([deviceId, n]) => n > (floors[deviceId] ?? 0));
    if (grown.length === 0) return { ...result, warnings: withW17(input, result), floors };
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

// crypto-spec § Genesis: an own record naming an untraceable head forbids adopting another chain.
function ownChainMissing(input: C.ReplayInput, chain: C.AppliedEpoch[]): boolean {
  const rows = input.entries.filter(isRow);
  const kPub = C.kPub(input.spaceId);
  const epochs = new Map<string, { epoch: number; parent: C.KeyringHead | null }>();
  for (const row of rows) {
    const inner = open(row, [kPub]);
    if (!inner || kindOf(inner) !== 'epoch') continue;
    const { hash } = C.keyringHeadOf(C.chainLinkOf(row.record));
    epochs.set(hash, { epoch: row.record.epoch, parent: inner.keyringHead });
  }
  const bundles = [...chain.map((c) => c.bundle), ...(input.knownKeys?.values() ?? [])];
  const keys = [kPub, ...bundles.flatMap(keysOf)];
  const traced = (head: C.KeyringHead | null | undefined) => {
    while (head) {
      const at = epochs.get(head.hash);
      if (!at?.parent) return at?.epoch === 0;
      head = at.parent;
    }
    return true;
  };
  return rows.some((row) => {
    const { authorDeviceId, devSeq } = row.record;
    if (!input.ownDevices.has(authorDeviceId)) return false;
    return !input.isRevokedAbove(authorDeviceId, devSeq) && !traced(open(row, keys)?.keyringHead);
  });
}

// crypto-spec § Genesis; from-join and `all` joiners: § Epoch transitions.
function select(input: C.ReplayInput) {
  const self = C.memberKey(input.self);
  const created = input.entries.some((h) => {
    const { epoch, authorDeviceId } = linkOf(h);
    const own = input.ownDevices.has(authorDeviceId) || C.memberKey(authorOf(h)) === self;
    return own && epoch === 0;
  });
  const genesis = converge(input, C.replayKeyring);
  if (genesis.chain.length > 0 || created) return genesis;
  const joined = converge(input, C.admitJoiner);
  if (ownChainMissing(input, joined.chain)) return genesis;
  const admitted = joined.chain[0];
  if (!admitted) return joined;
  const all = admitted.state.members.get(self)?.historyFrom === undefined;
  const shares = openShares(input, joined.chain);
  const bad = shares.warnings;
  const knownKeys = new Map([...shares.keys, ...(input.knownKeys ?? [])]);
  const full = converge({ ...input, knownKeys }, C.replayKeyring);
  const same = full.chain.find((c) => c.state.epoch === admitted.state.epoch);
  // INVARIANT #14: earlier keys only once an applied state has cleared `historyFrom`.
  const cleared = full.chain.some((c) => {
    const member = c.state.members.get(self);
    const later = c.state.epoch > admitted.state.epoch;
    return later && member !== undefined && member.historyFrom === undefined;
  });
  if (sameAdmission(admitted, same) && (all || cleared))
    return { ...full, warnings: [...full.warnings, ...bad] };
  if (!all) return { ...joined, warnings: [...joined.warnings, ...bad] };
  const { recordId, version, authorDeviceId: deviceId } = admitted.record;
  const verdict: C.Verdict = { state: 'pending', reason: 'awaiting_history_keys' };
  const records = new Map([[`${recordId}/${String(version)}`, verdict]]);
  const verdicts = new Map([[hashOf(admitted.record), verdict]]);
  const warnings = [...full.warnings, ...bad];
  if (input.fullResync) warnings.push({ code: 'W5', deviceIds: [deviceId], recordIds: [recordId] });
  return { ...full, chain: [], skippedRoleChanges: [], records, verdicts, warnings };
}

// The applied keyring records the strict schemas refuse; any one of them holds the space.
function refusedBySchema(input: C.ReplayInput, result: C.JoinResult) {
  return input.entries.filter(isRow).filter((row) => {
    const { epoch } = row.record;
    const verdict = result.verdicts.get(rowHash(row));
    const skippedRole = verdict?.state === 'skipped' && verdict.reason === undefined;
    if (verdict?.state !== 'applied' && !skippedRole) return false;
    const bundle = result.chain.find((c) => c.state.epoch === epoch)?.bundle;
    const inner = open(row, [C.kPub(input.spaceId), ...keysOf(bundle)]);
    if (!KEYRING_KINDS.has(kindOf(inner))) return false;
    return !(
      S.RecordInner.safeParse(inner).success && S.KeyringPayload.safeParse(inner?.payload).success
    );
  });
}

// § Concurrent transitions: an applied head is final, so a chain that drops one publishes nothing.
function brokenPin(input: C.ReplayInput, chain: C.AppliedEpoch[]): ClientWarning | undefined {
  const { spaceId } = input;
  for (const [epoch, pin] of input.applied ?? []) {
    const at = chain.find((c) => c.state.epoch === epoch)?.record;
    if (at && C.keyringHeadOf(at).hash === pin.hash) continue;
    const held = input.entries.map(linkOf).find((l) => l.recordId === pin.recordId);
    const deviceIds = [...new Set([at, held].flatMap((l) => (l ? [l.authorDeviceId] : [])))];
    if (at) return { code: 'W16', spaceId, deviceIds, recordIds: [at.recordId, pin.recordId] };
    const flags = { badgeOnly: false, stubOnTop: false };
    return { code: 'W5', spaceId, deviceIds, recordIds: [pin.recordId], ...flags };
  }
  return undefined;
}

function attribute(
  input: C.ReplayInput,
  chain: C.AppliedEpoch[],
  verdicts: C.JoinResult['verdicts'],
  w: C.JoinWarning,
): ClientWarning[] {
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
    const members = [...(chain.at(-1)?.state.members.keys() ?? [])];
    const sealsAll = (cause: C.HeldRow) => {
      const payload = open(cause, [C.kPub(input.spaceId)])?.payload;
      const sealed = new Set(S.EpochPayload.safeParse(payload).data?.sealed.map(C.memberKey));
      return members.every((m) => sealed.has(m));
    };
    const causes = input.entries.filter(isRow).filter((row) => {
      const { recordId, authorDeviceId } = row.record;
      const named = recordId === causeRecordId && deviceIds.includes(authorDeviceId);
      return named && lost(verdicts.get(rowHash(row)));
    });
    const badgeOnly = members.length > 0 && causes.length > 0 && causes.every(sealsAll);
    return [{ ...base, code, causeRecordId, badgeOnly }];
  }
  return [{ ...base, code }];
}

function hint(spaceId: string, signed: C.AppliedEpoch, served: readonly unknown[]) {
  const parsed = served.map((entry) => S.UserRef.safeParse(entry));
  const users = parsed.flatMap((p) => (p.success ? [p.data] : []));
  const malformed = parsed.flatMap((p, i) => (p.success ? [] : [`invalid:${String(i)}`]));
  const listed = new Set(users.map(C.memberKey));
  const name = (u: C.UserRef) => `${u.userId}:${u.serverName}`;
  const unsigned = users.filter((u) => !signed.state.members.has(C.memberKey(u)));
  const unlisted = [...signed.state.members.values()].filter((u) => !listed.has(C.memberKey(u)));
  const unsignedUserIds = [...unsigned.map(name), ...malformed];
  const unlistedUserIds = unlisted.map(name);
  if (unsignedUserIds.length + unlistedUserIds.length === 0) return [];
  return [{ code: 'W4' as const, spaceId, unsignedUserIds, unlistedUserIds }];
}

export function replaySpace({ serverMembers, ...input }: SpaceReplayInput): SpaceReplay {
  Input.parse({ spaceId: input.spaceId, self: input.self, serverMembers });
  const result = select(input);
  const pins = new Map(input.applied);
  const nothing = {
    ...{ history: new Map<number, C.AppliedEpoch>(), pins, records: new Map<string, C.Verdict>() },
    verdicts: new Map<string, C.Verdict>(),
    ...{ skippedRoleChanges: [], floors: {} },
  };
  const refused = refusedBySchema(input, result);
  if (refused.length > 0) {
    const verdict: C.Verdict = { state: 'invalid', reason: 'bad_payload' };
    const records = new Map(
      refused.map(({ record }) => [`${record.recordId}/${String(record.version)}`, verdict]),
    );
    const verdicts = new Map(refused.map((row) => [rowHash(row), verdict]));
    const deviceIds = [...new Set(refused.map(({ record }) => record.authorDeviceId))];
    const recordIds = refused.map(({ record }) => record.recordId);
    const named = { code: 'W10' as const, spaceId: input.spaceId, deviceIds, recordIds };
    return { ...nothing, status: 'held', records, verdicts, warnings: [named] };
  }
  const broken = brokenPin(input, result.chain);
  const chain = broken ? [] : result.chain;
  const warnings = result.warnings.flatMap((w) => attribute(input, chain, result.verdicts, w));
  if (broken) {
    const raised = warnings.some((w) => w.code === broken.code);
    if (!raised && (broken.code === 'W16' || input.fullResync)) warnings.push(broken);
    return { ...nothing, status: 'pending', warnings };
  }
  for (const c of chain) pins.set(c.state.epoch, C.keyringHeadOf(c.record));
  const tip = chain.at(-1);
  if (tip && serverMembers) warnings.push(...hint(input.spaceId, tip, serverMembers));
  const history = new Map(chain.map((c) => [c.state.epoch, c]));
  const { records, verdicts, skippedRoleChanges, floors } = result;
  const status = tip ? 'published' : 'pending';
  return { status, history, pins, records, verdicts, warnings, skippedRoleChanges, floors };
}
