import { stubOf } from '@moneta/crypto';
import { ErrorCode, PushRecord, type PushOutcome } from '@moneta/protocol';
import { Envelope, RecordStub } from '@moneta/schema';
import pg from 'pg';
import { z } from 'zod';
import { NotFoundError, UnavailableError } from '../errors.js';
import type { SpaceId } from '../keys.js';
import type {
  RecordCommitItem,
  RecordCommitResult,
  RecordEntry,
  Records,
} from '../ports/records.js';
import { query } from './client.js';
import { isRetryable, toStorageError } from './errors.js';
import { acceptsEpoch, transitionSchema } from '../memory/spaces.js';
import type { CommitStep } from '../ports/spaces.js';
import { createOutboxWriter } from './outbox.js';
import { applyTransition, readSpace } from './spaces.js';
import { transaction, type Run, type Transaction } from './users.js';

type OnStep = (step: CommitStep) => void | Promise<void>;
const counter = z.int().nonnegative();
const common = { envelope: PushRecord.omit({ deleted: true }), deleted: z.boolean() };
const batchSchema = z.strictObject({
  expectedRevision: counter,
  create: z
    .strictObject({
      kind: z.enum(['ledger', 'personal', 'chat']),
      parentSpaceId: Envelope.shape.spaceId.optional(),
    })
    .optional(),
  requireAll: z.boolean().optional(),
  transition: z.unknown().optional(),
  items: z.array(
    z.discriminatedUnion('store', [
      z.strictObject({ ...common, store: z.literal('normal'), immutable: z.boolean().optional() }),
      z.strictObject({ ...common, store: z.literal('stub_only'), reason: ErrorCode }),
    ]),
  ),
});

const columns =
  'space_id, record_id, seq, epoch, schema_version, format, author_device_id, version, dev_seq, prev_hash, nonce, signature';
const rowsSql = `select ${columns}, ciphertext, updated_at, deleted_at, null::bytea as ciphertext_hash, null::timestamptz as superseded_at from records`;
const stubsSql = `select ${columns}, null::bytea as ciphertext, null::timestamptz as updated_at, null::timestamptz as deleted_at, ciphertext_hash, superseded_at from record_stubs`;

type DbEntry = {
  space_id: string;
  record_id: string;
  seq: string;
  epoch: number;
  schema_version: number;
  format: number;
  author_device_id: string;
  version: number;
  dev_seq: string;
  prev_hash: Buffer;
  nonce: Buffer;
  signature: Buffer;
  ciphertext: Buffer | null;
  updated_at: Date | null;
  deleted_at: Date | null;
  ciphertext_hash: Buffer | null;
  superseded_at: Date | null;
};
const bytes = (value: string) => Buffer.from(value, 'base64url');
function decode(r: DbEntry): RecordEntry {
  const header = {
    spaceId: r.space_id,
    recordId: r.record_id,
    seq: Number(r.seq),
    epoch: r.epoch,
    schemaVersion: r.schema_version,
    format: r.format,
    authorDeviceId: r.author_device_id,
    version: r.version,
    devSeq: Number(r.dev_seq),
    prevHash: r.prev_hash.toString('base64url'),
    nonce: r.nonce.toString('base64url'),
    signature: r.signature.toString('base64url'),
  };
  return r.ciphertext
    ? Envelope.parse({
        ...header,
        ciphertext: r.ciphertext.toString('base64url'),
        updatedAt: r.updated_at?.toISOString(),
        deletedAt: r.deleted_at?.toISOString() ?? null,
      })
    : RecordStub.parse({
        ...header,
        ciphertextHash: r.ciphertext_hash?.toString('base64url'),
        supersededAt: r.superseded_at?.toISOString(),
      });
}

type Copy = Pick<Envelope, 'recordId' | 'version' | 'authorDeviceId'>;
const key = (e: Copy) => [e.recordId, e.version, e.version === 1 ? '' : e.authorDeviceId].join(':');
const device = (e: Pick<Envelope, 'authorDeviceId' | 'devSeq'>) =>
  [e.authorDeviceId, e.devSeq].join(':');

async function load(run: Run, id: SpaceId, items: readonly RecordCommitItem[]) {
  const ids = items.map((i) => i.envelope.recordId);
  const filter = 'where space_id=$1 and record_id=any($2::uuid[])';
  const versions = items.map((i) => i.envelope.version);
  const matching =
    'where space_id=$1 and (record_id,version) in (select * from unnest($2::uuid[],$3::int[]))';
  const entries = (
    await run<DbEntry>(`${rowsSql} ${filter} union all ${stubsSql} ${matching}`, [
      id,
      ids,
      versions,
    ])
  ).rows.map(decode);
  const used = `where space_id=$1 and (author_device_id,dev_seq) in (select * from unnest($2::uuid[],$3::bigint[]))`;
  const counters = await run<{ author_device_id: string; dev_seq: string }>(
    `
    select author_device_id,dev_seq from records ${used} union all
    select author_device_id,dev_seq from record_stubs ${used}`,
    [id, items.map((i) => i.envelope.authorDeviceId), items.map((i) => i.envelope.devSeq)],
  );
  const refusals = await run<Copy & { reason: string }>(
    `select record_id as "recordId",version,author_device_id as "authorDeviceId",reason from push_refusals ${matching}`,
    [id, ids, versions],
  );
  const marks = await run<{ record_id: string }>(
    `select record_id from transition_records ${filter}`,
    [id, ids],
  );
  return {
    copies: new Map(entries.map((e) => [key(e), e])),
    winners: new Map(
      entries.filter((e): e is Envelope => 'ciphertext' in e).map((e) => [e.recordId, e]),
    ),
    devices: new Set(counters.rows.map((r) => [r.author_device_id, r.dev_seq].join(':'))),
    reasons: new Map(refusals.rows.map((r) => [key(r), ErrorCode.parse(r.reason)])),
    immutable: new Set(marks.rows.map((r) => r.record_id)),
  };
}

function stub(row: Envelope, supersededAt: string): RecordStub {
  const { ciphertext, updatedAt: _time, deletedAt: _hint, ...header } = row;
  const result = stubOf({
    ...header,
    prevHash: bytes(row.prevHash),
    nonce: bytes(row.nonce),
    signature: bytes(row.signature),
    ciphertext: bytes(ciphertext),
  });
  return {
    ...header,
    ciphertextHash: Buffer.from(result.ciphertextHash).toString('base64url'),
    supersededAt,
  };
}

function plan(
  state: Awaited<ReturnType<typeof load>>,
  items: readonly RecordCommitItem[],
  first: number,
  transition: boolean,
) {
  const { copies, winners, devices, reasons, immutable } = state;
  const now = new Date().toISOString();
  const rows = new Map<string, Envelope>();
  const stubs = new Map<number, RecordStub>();
  const refusals: unknown[][] = [];
  const marks: unknown[][] = [];
  let count = 0;
  const choices = items.map((item) => {
    const e = item.envelope;
    const k = key(e);
    const old = copies.get(k);
    const mark = () => {
      if (immutable.has(e.recordId)) return;
      immutable.add(e.recordId);
      marks.push([e.spaceId, e.recordId]);
    };
    if (old) {
      if (old.authorDeviceId !== e.authorDeviceId || old.nonce !== e.nonce) return undefined;
      if (transition) mark();
      return old;
    }
    if (devices.has(device(e)) || (e.version > 1 && immutable.has(e.recordId))) return undefined;
    devices.add(device(e));
    const row = {
      ...e,
      seq: counter.parse(first + count++),
      updatedAt: now,
      deletedAt: item.deleted ? now : null,
    };
    copies.set(k, row);
    if (item.store === 'stub_only') {
      reasons.set(k, item.reason);
      refusals.push([e.spaceId, e.recordId, e.version, e.authorDeviceId, item.reason, now]);
      stubs.set(row.seq, stub(row, now));
    } else {
      if (transition || item.immutable) mark();
      const current = rows.get(e.recordId) ?? winners.get(e.recordId);
      if (
        current &&
        (current.version > e.version ||
          (current.version === e.version && current.authorDeviceId < e.authorDeviceId))
      ) {
        stubs.set(row.seq, stub(row, now));
      } else {
        if (current) stubs.set(current.seq, stub(current, now));
        rows.set(e.recordId, row);
      }
    }
    return row;
  });
  // Resolve after the whole batch, since even a retry may have been demoted.
  const results = (publish: boolean) =>
    items.map(({ envelope: { recordId } }, i): z.infer<typeof PushOutcome> => {
      const entry = choices[i];
      if (!entry || (!publish && entry.seq >= first))
        return { recordId, outcome: 'refused', reason: 'conflict' };
      const { seq } = entry;
      const reason = reasons.get(key(entry));
      if (reason) return { recordId, seq, outcome: 'refused_stub', reason };
      return {
        recordId,
        seq,
        outcome: 'ciphertextHash' in entry || (publish && stubs.has(seq)) ? 'stub' : 'row',
      };
    });
  const conflicts = choices.includes(undefined);
  return {
    count,
    rows,
    stubs,
    refusals,
    marks,
    results,
    conflicts,
    retry: items.length > 0 && !count && !conflicts,
  };
}

function values(data: unknown[][]) {
  const params: unknown[] = [];
  const sql = data
    .map((row) => '(' + row.map((v) => '$' + String(params.push(v))).join(',') + ')')
    .join(',');
  return { sql, params };
}

function header(e: RecordEntry) {
  return [
    e.spaceId,
    e.recordId,
    e.seq,
    e.epoch,
    e.schemaVersion,
    e.format,
    e.authorDeviceId,
    e.version,
    e.devSeq,
    bytes(e.prevHash),
    bytes(e.nonce),
    bytes(e.signature),
  ];
}

// Throw through transaction() to undo provisional creation or a failed allocation.
class Rollback extends Error {
  constructor(readonly result: RecordCommitResult) {
    super();
  }
}

async function publish(
  { run, client }: Transaction,
  id: SpaceId,
  p: ReturnType<typeof plan>,
  onStep?: OnStep,
) {
  await run('update spaces set next_seq=next_seq+$2 where space_id=$1 returning next_seq', [
    id,
    p.count,
  ]);
  await onStep?.('seq_allocated');
  if (p.rows.size) {
    const { sql, params } = values(
      [...p.rows.values()].map((e) => [
        ...header(e),
        bytes(e.ciphertext),
        e.updatedAt,
        e.deletedAt,
      ]),
    );
    const fields = columns + ', ciphertext, updated_at, deleted_at';
    const updates = fields
      .split(', ')
      .slice(2)
      .map((c) => `${c}=excluded.${c}`)
      .join(',');
    try {
      await client.query(
        `insert into records (${fields}) values ${sql} on conflict (space_id,record_id) do update set ${updates}`,
        params,
      );
    } catch (error) {
      if (
        error instanceof pg.DatabaseError &&
        error.code === '23505' &&
        error.constraint === 'records_space_dev_seq'
      ) {
        throw new Rollback({ status: 'rejected', results: p.results(false) });
      }
      throw isRetryable(error) ? error : toStorageError(error);
    }
  }
  const insert = async (target: string, data: unknown[][]) => {
    if (!data.length) return;
    const { sql, params } = values(data);
    await run(`insert into ${target} values ${sql}`, params);
  };
  await insert(
    `record_stubs (${columns}, ciphertext_hash, superseded_at)`,
    [...p.stubs.values()].map((e) => [...header(e), bytes(e.ciphertextHash), e.supersededAt]),
  );
  await insert(
    'push_refusals (space_id,record_id,version,author_device_id,reason,created_at)',
    p.refusals,
  );
  await insert('transition_records (space_id,record_id)', p.marks);
}

async function commit(
  tx: Transaction,
  id: SpaceId,
  batch: z.infer<typeof batchSchema>,
  onStep?: OnStep,
): Promise<RecordCommitResult> {
  const { run } = tx;
  const { create, expectedRevision, items } = batch;
  const created =
    create &&
    expectedRevision === 0 &&
    (
      await run(
        'insert into spaces (space_id,kind,parent_space_id,revision) values ($1,$2,$3,1) on conflict do nothing',
        [id, create.kind, create.parentSpaceId],
      )
    ).rowCount === 1;
  const space = (
    await run<{ revision: string; next_seq: string }>(
      'select revision,next_seq from spaces where space_id=$1 for update',
      [id],
    )
  ).rows[0];
  if (!space) {
    if (expectedRevision !== 0) return { status: 'stale', revision: 0 };
    throw new NotFoundError();
  }
  const revision = created ? 0 : counter.parse(Number(space.revision));
  const p = plan(
    await load(run, id, items),
    items,
    counter.parse(Number(space.next_seq)),
    batch.transition !== undefined,
  );
  if (p.retry) return { status: 'committed', results: p.results(false) };
  if (expectedRevision !== revision) return { status: 'stale', revision };
  const results = p.results(true);
  const previous =
    batch.transition !== undefined && !created ? await readSpace(run, id) : undefined;
  let applied;
  if (batch.transition !== undefined) {
    const parsed = transitionSchema.safeParse(batch.transition);
    if (!parsed.success) throw new UnavailableError('invalid space transition');
    const next = parsed.data;
    z.array(z.literal(next.epoch))
      .min(1)
      .parse(items.map((i) => i.envelope.epoch));
    if (
      !acceptsEpoch(previous, next.epoch) ||
      results.some((r) => r.outcome === 'refused' || r.outcome === 'refused_stub')
    )
      throw new Rollback({ status: 'rejected', results: p.results(false) });
    if (next.epoch !== previous?.epoch) applied = next;
  }
  if ((batch.requireAll && p.conflicts) || (created && !p.rows.size))
    throw new Rollback({ status: 'rejected', results: p.results(false) });
  if (p.count) await publish(tx, id, p, onStep);
  await onStep?.('items_stored');
  const events = applied ? await applyTransition(run, id, previous, applied) : [];
  await onStep?.('transition_applied');
  await onStep?.('before_outbox');
  const writer = createOutboxWriter(tx.client, true);
  for (const event of events) await writer.append({ kind: 'space', key: id }, event);
  return { status: 'committed', results };
}

const batchSize = 500;
async function purge(run: Run, id: SpaceId, cutoff: Date) {
  await run('select space_id from spaces where space_id=$1 for update', [id]);
  const rows = await run(
    `delete from records where space_id=$1 and seq in
    (select seq from records where space_id=$1 and deleted_at<$2 order by seq limit $3)`,
    [id, cutoff, batchSize],
  );
  const stubs = await run<{ n: number }>(
    `with removed as (
    delete from record_stubs where space_id=$1 and seq in
    (select seq from record_stubs where space_id=$1 and superseded_at<$2 order by seq limit $3)
    returning record_id,version,author_device_id
  ), forgotten as (
    delete from push_refusals where space_id=$1 and (record_id,version,author_device_id) in (select * from removed)
  ) select count(*)::int as n from removed`,
    [id, cutoff, batchSize],
  );
  return (rows.rowCount ?? 0) + counter.parse(stubs.rows[0]?.n);
}

export function createRecords(pool: pg.Pool, onStep?: OnStep): Records {
  return {
    async commit(id, batch) {
      const parsed = batchSchema
        .refine((b) => b.items.every((i) => i.envelope.spaceId === id))
        .parse(batch);
      try {
        return await transaction(pool, (tx) => commit(tx, id, parsed, onStep));
      } catch (error) {
        if (error instanceof Rollback) return error.result;
        throw error;
      }
    },
    async readRange(id, cursor, limit, direction) {
      const asc = z.enum(['asc', 'desc']).parse(direction) === 'asc';
      const order = asc ? 'asc' : 'desc';
      const range = `where space_id=$1 and seq ${asc ? '>' : '<'} $2 order by seq ${order} limit $3`;
      const result = await query<DbEntry>(
        pool,
        `(${rowsSql} ${range}) union all (${stubsSql} ${range}) order by seq ${order} limit $3`,
        [id, counter.parse(cursor), counter.parse(limit)],
      );
      return result.rows.map(decode);
    },
    async getStubs(id, ids) {
      const result = await query<DbEntry>(
        pool,
        `${stubsSql} where space_id=$1 and record_id=any($2::uuid[]) order by seq`,
        [id, z.array(Envelope.shape.recordId).parse(ids)],
      );
      return result.rows.map((row) => RecordStub.parse(decode(row)));
    },
    async purgeBefore(id, horizon) {
      const cutoff = z.date().parse(new Date(z.int().parse(horizon)));
      let total = 0;
      for (;;) {
        const n = await transaction(pool, ({ run }) => purge(run, id, cutoff));
        total += n;
        if (n < batchSize) return total;
      }
    },
  };
}
