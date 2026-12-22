import { Envelope, RecordStub } from '@moneta/schema';
import { z } from 'zod';
import { defineEndpoint } from './endpoint.js';
import { ErrorCode } from './errors.js';

export const MAX_PULL_LIMIT = 500;
export const MAX_PUSH_RECORDS = 500;

const { spaceId, recordId, seq } = Envelope.shape;

// Query values arrive as text on the server and as numbers from a typed client.
const queryInt = (min: number, max = Number.MAX_SAFE_INTEGER) =>
  z
    .union([z.number(), z.string().regex(/^(0|[1-9]\d*)$/)])
    .transform(Number)
    .pipe(z.int().min(min).max(max));

const limit = queryInt(1, MAX_PULL_LIMIT);
const since = queryInt(0);

export const SyncPullQuery = z.strictObject({ since, limit });
export const MessagesPullQuery = z.union([
  z.strictObject({ before: queryInt(1), limit }),
  z.strictObject({ since, limit }),
]);

export const PullPage = z.object({
  records: z.array(z.unknown()),
  nextSeq: z.int().min(0),
  hasMore: z.boolean(),
});
export type PullPage = z.infer<typeof PullPage>;

export type PullEntry =
  { ok: true; entry: Envelope | RecordStub } | { ok: false; reason: 'malformed' };

const Entry = z.union([Envelope, RecordStub]);

export function parsePullEntry(value: unknown, requestedSpaceId: string): PullEntry {
  const parsed = Entry.safeParse(value);
  return parsed.success && parsed.data.spaceId === requestedSpaceId
    ? { ok: true, entry: parsed.data }
    : { ok: false, reason: 'malformed' };
}

export const PushRecord = Envelope.omit({ seq: true, updatedAt: true, deletedAt: true }).extend({
  deleted: z.boolean(),
});
export type PushRecord = z.infer<typeof PushRecord>;

export const PushRequest = z
  .strictObject({ records: z.array(PushRecord).min(1).max(MAX_PUSH_RECORDS) })
  .refine(
    ({ records }) => records.every((r) => r.spaceId === records[0]?.spaceId),
    'records of more than one space',
  );
export type PushRequest = z.infer<typeof PushRequest>;

/** The body check of a push to `/{sync,messages}/{spaceId}/batch`. */
export const pushRequestFor = (pathSpaceId: string) =>
  PushRequest.refine(
    ({ records }) => records[0]?.spaceId === pathSpaceId,
    'spaceId differs from the path',
  );

export const PushOutcome = z.discriminatedUnion('outcome', [
  z.object({ recordId, outcome: z.literal('row'), seq }),
  z.object({ recordId, outcome: z.literal('stub'), seq }),
  z.object({ recordId, outcome: z.literal('refused_stub'), seq, reason: ErrorCode }),
  z.object({ recordId, outcome: z.literal('refused'), reason: ErrorCode }),
]);
export const PushResult = z.object({ results: z.array(PushOutcome) });
export type PushResult = z.infer<typeof PushResult>;

const params = z.strictObject({ spaceId });
const pushQuery = <const K extends [string, ...string[]]>(kinds: K) =>
  z.strictObject({ kind: z.enum(kinds).optional(), parentSpaceId: spaceId.optional() });

const pull = { method: 'GET', auth: 'dpop', params, response: PullPage } as const;
const push = {
  method: 'POST',
  auth: 'dpop',
  params,
  body: PushRequest,
  response: PushResult,
} as const;

export const SYNC_ENDPOINTS = [
  defineEndpoint({
    ...pull,
    id: 'sync.pull',
    role: 'sync',
    path: '/sync/{spaceId}',
    query: SyncPullQuery,
  }),
  defineEndpoint({
    ...push,
    id: 'sync.push',
    role: 'sync',
    path: '/sync/{spaceId}/batch',
    query: pushQuery(['ledger', 'personal']),
  }),
];

export const MESSAGES_ENDPOINTS = [
  defineEndpoint({
    ...pull,
    id: 'messages.pull',
    role: 'messages',
    path: '/messages/{spaceId}',
    query: MessagesPullQuery,
  }),
  defineEndpoint({
    ...push,
    id: 'messages.push',
    role: 'messages',
    path: '/messages/{spaceId}/batch',
    query: pushQuery(['chat']),
  }),
];
