import type { LiveSnapshot, RecordEnvelope } from '@moneta/crypto';
import type { LocalStore, SpaceData } from '../local/local-store.js';
import type { ApplyResult } from './apply-records.js';
import { recordHashOf } from './copy-judgments.js';
import { maintainSpace, type MaintenanceInput } from './maintenance.js';
import type { SpaceReplay } from './replay.js';

type Verified = {
  replay: Pick<SpaceReplay, 'status' | 'pins' | 'verdicts'>;
  judged: ApplyResult['judged'];
  // All acceptOpeningSnapshot results over verified winners at this revision.
  live: readonly { payload: Pick<LiveSnapshot['payload'], 'config'> }[];
};

const keyring = new Set(['epoch', 'membership', 'member_list', 'key_share']);

function pinnedRecordIds(data: SpaceData, { replay, judged, live }: Verified) {
  const ids = new Set([...replay.pins.values()].map((head) => head.recordId));
  for (const [id, copies] of judged)
    if (copies.some(({ inner }) => inner.payload && keyring.has(inner.payload.kind))) ids.add(id);

  // A rival at the same id/version can mask a withdrawal in replay.records.
  const protect = (record: RecordEnvelope) => {
    const verdict = replay.verdicts.get(recordHashOf(record));
    if (verdict && (verdict.state !== 'applied' || verdict.reason === 'withdrawal'))
      ids.add(record.recordId);
  };
  for (const { record } of data.winners.values()) protect(record);
  for (const copy of data.evidence) if (copy.kind === 'record') protect(copy.record);

  for (const {
    payload: { config },
  } of live) {
    if (config.walletMeta) ids.add(config.walletMeta.recordId);
    for (const entry of [...config.categories, ...config.budgets]) ids.add(entry.recordId);
  }
  return ids;
}

// Skipping the transaction also protects orphan stubs and expired rejection metadata.
export function maintainVerifiedSpace(
  store: LocalStore,
  data: SpaceData,
  input: Omit<MaintenanceInput, 'revision' | 'pinnedRecordIds'>,
  verified: Verified,
) {
  if (verified.replay.status !== 'published') return undefined;
  return maintainSpace(store, {
    ...input,
    revision: data.revision,
    pinnedRecordIds: pinnedRecordIds(data, verified),
  });
}
