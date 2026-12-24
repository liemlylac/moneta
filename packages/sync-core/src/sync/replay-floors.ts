import * as C from '@moneta/crypto';
import * as S from '@moneta/schema';
import { z } from 'zod';

export type FloorReplayInput = Omit<C.ReplayInput, 'floors'>;

const Input = z.object({ spaceId: S.KeyringHead.shape.recordId, self: S.UserRef });

const isRow = (h: C.Held): h is C.HeldRow => !('stub' in h);
const linkOf = (h: C.Held) => (isRow(h) ? C.chainLinkOf(h.record) : h.stub);
const authorOf = (h: C.Held) => (isRow(h) ? h.ctx.author : h.author);

function open(row: C.HeldRow, key: Uint8Array) {
  try {
    const read = C.verifyRecord(row.record, { ...row.ctx, canWrite: () => true, keys: [key] });
    return read.status === 'verified' ? read.inner : undefined;
  } catch (e) {
    if (e instanceof C.RecordError && ['bad_ciphertext', 'bad_payload'].includes(e.code)) return;
    throw e;
  }
}

// crypto-spec § Integrity rule 7: the checkpoints that open with keys of applied epochs.
function checkpointsUnder(input: FloorReplayInput, chain: readonly C.AppliedEpoch[]) {
  const keys = new Map<number, Uint8Array>();
  for (const epoch of input.applied?.keys() ?? []) {
    const known = input.knownKeys?.get(epoch);
    if (known) keys.set(epoch, known.ek);
  }
  for (const { state, bundle } of chain) if (bundle) keys.set(state.epoch, bundle.ek);
  return input.entries.filter(isRow).flatMap((row) => {
    const key = keys.get(row.record.epoch);
    const payload = S.CheckpointPayload.safeParse(key && open(row, key)?.payload);
    const { authorDeviceId } = row.record;
    return payload.success ? [{ authorDeviceId, floors: payload.data.floors }] : [];
  });
}

// Replays until the floors stop growing. In the returned state every floor comes from a
// non-revoked device of a member and passes no stub on top of an active author.
export function replayWithFloors<R extends Pick<C.ReplayResult, 'chain'>>(
  input: FloorReplayInput,
  replay: (input: C.ReplayInput) => R,
): R & { floors: C.DevSeqMap } {
  Input.parse({ spaceId: input.spaceId, self: input.self });
  const authors = new Map(input.entries.map((h) => [linkOf(h).authorDeviceId, authorOf(h)]));
  const accounted = input.entries.map((h) => ({ link: linkOf(h), stub: !isRow(h) }));
  // Only ever grow, so a state that depends on its own floors cannot oscillate.
  const barred = new Set<string>();
  const pinned: C.StubRef[] = [];
  let floors: Record<string, number> = {};
  const used = new Set<string>();
  for (;;) {
    const result = replay({ ...input, floors: { ...floors } });
    const members = result.chain.at(-1)?.state.members;
    const active = (deviceId: string) => {
      const user = authors.get(deviceId);
      if (!user || !members?.has(C.memberKey(user))) return false;
      return !input.isRevokedAbove(deviceId, Number.MAX_SAFE_INTEGER);
    };
    const passed = C.stubsOnTop(accounted, floors).filter(
      (s) => active(s.authorDeviceId) && (floors[s.authorDeviceId] ?? 0) >= s.devSeq,
    );
    const stale = [...used].filter((deviceId) => !active(deviceId));
    if (passed.length > 0 || stale.length > 0) {
      pinned.push(...passed);
      for (const deviceId of stale) barred.add(deviceId);
      floors = {};
      used.clear();
      continue;
    }
    const usable = checkpointsUnder(input, result.chain).filter(
      (c) => active(c.authorDeviceId) && !barred.has(c.authorDeviceId),
    );
    const next = C.purgeFloors(usable, active, pinned);
    const grown = Object.entries(next).filter(([deviceId, n]) => n > (floors[deviceId] ?? 0));
    if (grown.length === 0) return { ...result, floors };
    Object.assign(floors, Object.fromEntries(grown));
    for (const { authorDeviceId } of usable) used.add(authorDeviceId);
  }
}
