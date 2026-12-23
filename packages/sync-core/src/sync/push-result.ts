import {
  encodePushRecord,
  ErrorBody,
  ERRORS,
  PushOutcome,
  PushResult,
  pushRequestFor,
  type PushRecord,
} from '@moneta/protocol';
import { z } from 'zod';
import type { LocalStore, QueuedCopy } from '../local/local-store.js';
import type { ClientWarning } from '../local/warnings.js';

type PushAttempt = {
  readonly spaceId: string;
  readonly request: { readonly records: readonly Readonly<PushRecord>[] };
};

type Reconciliation = {
  status: 'applied' | 'malformed' | 'unknown_format';
  warnings: ClientWarning[];
};

// A missing seq can raise W12 but never permits a partial commit.
const [row, stub, refusedStub] = PushOutcome.options;
const MissingSeqResult = PushResult.extend({
  results: z.array(
    z.union([
      PushOutcome,
      row.extend({ seq: z.never().nullish() }),
      stub.extend({ seq: z.never().nullish() }),
      refusedStub.extend({ seq: z.never().nullish() }),
    ]),
  ),
});

export function isPushPending(copy: Pick<QueuedCopy, 'receipt'>): boolean {
  return copy.receipt?.seq == null;
}

function matches(record: QueuedCopy['record'], deleted: boolean, sent: PushRecord): boolean {
  if (
    record.recordId !== sent.recordId ||
    record.authorDeviceId !== sent.authorDeviceId ||
    record.devSeq !== sent.devSeq
  ) {
    return false;
  }
  const wire = encodePushRecord(record, deleted);
  return Object.entries(sent).every(([key, value]) => Reflect.get(wire, key) === value);
}

function correlated(records: PushRecord[], results: readonly { recordId: string }[]): boolean {
  return (
    results.length === records.length &&
    records.every((record, index) => record.recordId === results[index]?.recordId)
  );
}

function w12(spaceId: string, recordId: string): ClientWarning {
  return { code: 'W12', spaceId, recordId };
}

export async function reconcilePush(
  store: LocalStore,
  attempt: PushAttempt,
  rawReply: unknown,
): Promise<Reconciliation> {
  const { spaceId } = attempt;
  const { records } = pushRequestFor(spaceId).parse(attempt.request);
  const parsed = PushResult.safeParse(rawReply);
  if (!parsed.success) {
    const error = ErrorBody.safeParse(rawReply);
    if (error.success && error.data.error.code === 'unknown_format' && error.data.error.retryable) {
      return { status: 'unknown_format', warnings: [] };
    }

    const missing = MissingSeqResult.safeParse(rawReply);
    const warnings: ClientWarning[] = [];
    if (missing.success && correlated(records, missing.data.results)) {
      const { queue } = await store.read(spaceId);
      records.forEach((sent, index) => {
        const result = missing.data.results[index];
        if (
          result &&
          result.outcome !== 'refused' &&
          result.seq == null &&
          queue.some((copy) => isPushPending(copy) && matches(copy.record, copy.deleted, sent))
        ) {
          warnings.push(w12(spaceId, sent.recordId));
        }
      });
    }
    return { status: 'malformed', warnings };
  }

  const { results } = parsed.data;
  if (!correlated(records, results)) return { status: 'malformed', warnings: [] };

  const warnings = await store.transact(spaceId, (draft) => {
    const refused = new Set<string>();
    results.forEach((result, index) => {
      const sent = records[index];
      if (!sent) return;
      const copy = draft.queue.find(
        (entry) => isPushPending(entry) && matches(entry.record, entry.deleted, sent),
      );
      if (!copy) return;
      const reason = 'reason' in result ? result.reason : null;
      copy.receipt = {
        outcome: result.outcome,
        seq: 'seq' in result ? result.seq : null,
        reason: reason === null || Object.hasOwn(ERRORS, reason) ? reason : 'refused',
      };
      if (reason !== null) {
        refused.add(sent.recordId);
        return;
      }
      const winner = draft.winners.get(sent.recordId);
      if (winner && matches(winner.record, sent.deleted, sent)) winner.dirty = false;
    });
    return [...refused].map((recordId) => w12(spaceId, recordId));
  });
  return { status: 'applied', warnings };
}
