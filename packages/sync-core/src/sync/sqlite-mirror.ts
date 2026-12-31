import { checkPin, type Pin, type PinCheck, type RecordEnvelope } from '@moneta/crypto';
import type { SignedRevocation, SignedRotation, UserRef } from '@moneta/crypto';
import { z } from 'zod';
import { assertSpaceId, checkCommit, emptySpace, LocalStoreError } from '../local/local-store.js';
import type { Change, HeldState, LocalStore, SpaceData } from '../local/local-store.js';
import { MIRROR_DDL_V1 } from '../local/mirror-ddl.js';
import { MemoryTrustStore, TrustStoreError } from '../local/trust-store.js';
import type { Obligation, ObligationPatch, PinScope, ServerPin } from '../local/trust-store.js';
import type { SignedEvidence, SpaceKind, TrustStore } from '../local/trust-store.js';

export type SqlValue = string | number | null | Uint8Array;
export interface SqlRun {
  all(sql: string, params?: readonly SqlValue[]): unknown[];
  exec(script: string): void;
}
export interface SqlExecutor {
  // One write-locking transaction, never nested: commit on return, roll back on throw. `work` is
  // synchronous, so calls on one connection cannot interleave; other writers must wait or fail.
  transaction<T>(work: (run: SqlRun) => T): Promise<T>;
}

const QUEUE_DDL = `
CREATE TABLE sync_queue (
  space_id TEXT NOT NULL, record_id TEXT NOT NULL, author_device_id TEXT NOT NULL,
  version INTEGER NOT NULL, epoch INTEGER NOT NULL, schema_version INTEGER NOT NULL,
  format INTEGER NOT NULL, dev_seq INTEGER NOT NULL,
  prev_hash BLOB NOT NULL CHECK (length(prev_hash) = 32),
  nonce BLOB NOT NULL CHECK (length(nonce) = 24),
  signature BLOB NOT NULL CHECK (length(signature) = 64),
  ciphertext BLOB NOT NULL, deleted INTEGER NOT NULL CHECK (deleted IN (0, 1)), batch_id TEXT,
  queued_at INTEGER NOT NULL, attempts INTEGER NOT NULL CHECK (attempts >= 0),
  not_before INTEGER NOT NULL, redone_at TEXT NOT NULL, receipt_outcome TEXT, receipt_seq INTEGER,
  receipt_reason TEXT CHECK (receipt_reason NOT GLOB '*[^a-z0-9_]*')
) STRICT;
CREATE INDEX sync_queue_space ON sync_queue (space_id);
CREATE TRIGGER sync_queue_immutable BEFORE UPDATE ON sync_queue
BEGIN SELECT RAISE(ABORT, 'immutable'); END;
`;

const TRUST_TABLES = [
  ...['trust_pins', 'trust_evidence', 'trust_revocations', 'trust_rotations'],
  ...['trust_space_kinds', 'trust_obligations', 'trust_server_pins'],
];
const ROW_VERSION = 1;
const VERSION_DDL = TRUST_TABLES.map(
  (table) =>
    `ALTER TABLE ${table} ADD COLUMN row_version INTEGER NOT NULL DEFAULT ${String(ROW_VERSION)};`,
).join('');

export async function migrateMirror(db: SqlExecutor): Promise<void> {
  await db.transaction((run) => {
    run.exec('CREATE TABLE IF NOT EXISTS mirror_schema (version INTEGER PRIMARY KEY) STRICT');
    const applied = run.all('SELECT version FROM mirror_schema');
    if (!applied.length) {
      run.exec(MIRROR_DDL_V1 + QUEUE_DDL + VERSION_DDL);
      run.all('INSERT INTO mirror_schema VALUES (1)');
    }
    if (run.all('SELECT version FROM mirror_schema WHERE version = 1').length) {
      run.exec('ALTER TABLE signed_evidence ADD COLUMN updated_at INTEGER');
      run.exec('ALTER TABLE records_deferred ADD COLUMN updated_at INTEGER');
      run.exec('UPDATE mirror_schema SET version = 2');
    }
    if (run.all('SELECT version FROM mirror_schema WHERE version = 2').length) {
      run.exec(`CREATE TABLE IF NOT EXISTS trust_certificates (
        device_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, server_name TEXT NOT NULL,
        dsk_pub BLOB NOT NULL, security_level TEXT NOT NULL, created_at INTEGER NOT NULL,
        cert_sig BLOB NOT NULL, umk_pub BLOB NOT NULL,
        row_version INTEGER NOT NULL DEFAULT ${String(ROW_VERSION)}
      ) STRICT`);
      run.exec('UPDATE mirror_schema SET version = 3');
    }
  });
}

type Flat = Record<string, SqlValue>;
const snake = (name: string) => name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const camel = (name: string) => name.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

// An upsert keeps the rowid, so a changed row keeps its place; only key conflicts are tolerated.
function insert(run: SqlRun, table: string, flat: Flat, held: 'update' | 'keep' = 'update'): void {
  const columns = Object.keys(flat).map((key) => `"${snake(key)}"`);
  const marks = columns.map(() => '?').join(', ');
  const update = `UPDATE SET ${columns.map((c) => `${c} = excluded.${c}`).join(', ')}`;
  const sql = `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${marks})`;
  run.all(`${sql} ON CONFLICT DO ${held === 'keep' ? 'NOTHING' : update}`, Object.values(flat));
}
const select = (run: SqlRun, sql: string, ...params: SqlValue[]) =>
  run.all(sql, params).map((row) => {
    const entries = Object.entries(row as Flat).map(([key, value]) => [camel(key), value]);
    return Object.fromEntries(entries) as Flat;
  });

const int = z.number().int();
const nullableInt = int.nullable();
const blob = z.instanceof(Uint8Array).transform((b): Uint8Array => new Uint8Array(b));
const text = z.string();
const linkShape = {
  ...{ spaceId: text, recordId: text, authorDeviceId: text, version: int, epoch: int },
  ...{ schemaVersion: int, format: int, devSeq: int },
  ...{ prevHash: blob, nonce: blob, signature: blob },
};
const Envelope = z.object({ ...linkShape, ciphertext: blob });
const Stub = z.object({ ...linkShape, ciphertextHash: blob });
const held: Record<HeldState, HeldState> = {
  verified: 'verified',
  pending_key: 'pending_key',
  hidden: 'hidden',
  newer_format: 'newer_format',
  superseded: 'superseded',
  skipped: 'skipped',
};
const Winner = z.object({
  ...{ seq: nullableInt, updatedAt: nullableInt, deletedAt: nullableInt, receivedAt: int },
  ...{ dirty: int, state: z.enum(held) },
});
const Received = z
  .object({ seq: int, receivedAt: int, updatedAt: nullableInt })
  .transform(({ updatedAt, ...base }) => (updatedAt === null ? base : { ...base, updatedAt }));
const Version = z.object({ recordId: text, version: int, authorDeviceId: text });
const Rejected = z.object({
  ...{ rejectionId: text, seq: nullableInt, recordId: text.nullable() },
  ...{ authorDeviceId: text.nullable(), reason: text, receivedAt: int },
});
const Head = z.object({ epoch: int, recordId: text, version: int, hash: text });
const Counter = z.object({ deviceId: text, devSeq: int, prevHash: blob });
const Times = z.array(int);
const Queued = z.object({
  ...{ deleted: int, batchId: text.nullable(), queuedAt: int, attempts: int, notBefore: int },
  ...{ redoneAt: text, receiptOutcome: text.nullable() },
  ...{ receiptSeq: nullableInt, receiptReason: text.nullable() },
});
const Badge = z.object({ recordId: text, version: int, authorDeviceId: text, devSeq: int });

interface Table {
  name: string;
  key?: string; // set for maps (upsert by key); unset for ordered lists (append order kept)
  rows: (data: SpaceData) => Flat[];
  load: (row: Flat, data: SpaceData) => void;
}

const TABLES: Table[] = [
  {
    name: 'records_enc',
    key: 'recordId',
    rows: (d) =>
      [...d.winners.values()].map((w) => ({
        ...Envelope.parse(w.record),
        ...{ seq: w.seq, updatedAt: w.updatedAt, deletedAt: w.deletedAt },
        ...{ dirty: Number(w.dirty), state: w.state, receivedAt: w.receivedAt },
      })),
    load: (row, d) => {
      const record = Envelope.parse(row);
      const winner = Winner.parse(row);
      d.winners.set(record.recordId, { ...winner, record, dirty: winner.dirty === 1 });
    },
  },
  {
    name: 'signed_evidence',
    rows: (d) =>
      d.evidence.map((e) => ({
        ...(e.kind === 'stub'
          ? { ...Stub.parse(e.stub), ciphertext: null }
          : { ...Envelope.parse(e.record), ciphertextHash: null }),
        ...{ seq: e.seq, receivedAt: e.receivedAt, updatedAt: e.updatedAt ?? null },
      })),
    load: (row, d) => {
      d.evidence.push(
        row.ciphertext === null
          ? { kind: 'stub', stub: Stub.parse(row), ...Received.parse(row) }
          : { kind: 'record', record: Envelope.parse(row), ...Received.parse(row) },
      );
    },
  },
  {
    name: 'records_deferred',
    rows: (d) =>
      d.deferred.map(({ record, seq, receivedAt, updatedAt }) => ({
        ...Envelope.parse(record),
        ...{ seq, receivedAt, updatedAt: updatedAt ?? null },
      })),
    load: (row, d) => d.deferred.push({ record: Envelope.parse(row), ...Received.parse(row) }),
  },
  {
    name: 'record_versions',
    key: 'recordId',
    rows: (d) => [...d.versions].map(([recordId, v]) => ({ recordId, ...v })),
    load: (row, d) => {
      const { recordId, ...guard } = Version.parse(row);
      d.versions.set(recordId, guard);
    },
  },
  {
    name: 'records_rejected',
    key: 'rejectionId',
    rows: (d) => [...d.rejected].map(([rejectionId, r]) => ({ rejectionId, ...r })),
    load: (row, d) => {
      const { rejectionId, ...rejection } = Rejected.parse(row);
      d.rejected.set(rejectionId, rejection);
    },
  },
  {
    name: 'applied_heads',
    key: 'epoch',
    rows: (d) => [...d.appliedHeads].map(([epoch, head]) => ({ epoch, ...head })),
    load: (row, d) => {
      const { epoch, ...head } = Head.parse(row);
      d.appliedHeads.set(epoch, head);
    },
  },
  {
    name: 'device_counters',
    key: 'deviceId',
    rows: (d) => [...d.counters].map(([deviceId, c]) => ({ deviceId, ...c })),
    load: (row, d) => {
      const { deviceId, ...counters } = Counter.parse(row);
      d.counters.set(deviceId, counters);
    },
  },
  {
    name: 'sync_queue',
    rows: (d) =>
      d.queue.map((q) => ({
        ...Envelope.parse(q.record),
        ...{ deleted: Number(q.deleted), batchId: q.batchId, queuedAt: q.queuedAt },
        ...{ attempts: q.attempts, notBefore: q.notBefore, redoneAt: JSON.stringify(q.redoneAt) },
        receiptOutcome: q.receipt?.outcome ?? null,
        receiptSeq: q.receipt?.seq ?? null,
        receiptReason: q.receipt?.reason ?? null,
      })),
    load: (row, d) => {
      const { deleted, redoneAt, receiptOutcome, receiptSeq, receiptReason, ...meta } =
        Queued.parse(row);
      d.queue.push({
        ...meta,
        record: Envelope.parse(row),
        deleted: deleted === 1,
        redoneAt: Times.parse(JSON.parse(redoneAt)),
        receipt:
          receiptOutcome === null
            ? null
            : { outcome: receiptOutcome, seq: receiptSeq, reason: receiptReason },
      });
    },
  },
  {
    name: 'stub_badges',
    rows: (d) => d.badges.map((badge) => ({ ...Badge.parse(badge) })),
    load: (row, d) => d.badges.push(Badge.parse(row)),
  },
];

// A corrupt stored row throws; the Zod error is dropped because it can describe the value.
function load(run: SqlRun, spaceId: string) {
  const data = emptySpace();
  const rowIds = new Map<Table, SqlValue[]>();
  try {
    const [state] = select(run, 'SELECT * FROM sync_cursor WHERE space_id = ?', spaceId);
    if (state) {
      data.cursor = int.parse(state.cursor);
      data.revision = int.parse(state.revision);
      data.syncedAt = nullableInt.parse(state.syncedAt);
    }
    for (const table of TABLES) {
      const sql = `SELECT rowid AS row_id, * FROM ${table.name} WHERE space_id = ? ORDER BY rowid`;
      const rows = select(run, sql, spaceId);
      for (const row of rows) table.load(row, data);
      rowIds.set(
        table,
        rows.map((row) => row.rowId ?? null),
      );
    }
  } catch (error) {
    if (error instanceof z.ZodError || error instanceof SyntaxError)
      throw new LocalStoreError('corrupt');
    throw error;
  }
  return { data, rowIds };
}

const print = (row: Flat) =>
  JSON.stringify(Object.values(row).map((v) => (v instanceof Uint8Array ? [String(v)] : v)));

// Writes only what changed: by key for maps, from the first differing row for lists.
function save(run: SqlRun, spaceId: string, before: ReturnType<typeof load>, after: SpaceData) {
  for (const table of TABLES) {
    const { name, key } = table;
    const old = table.rows(before.data);
    const next = table.rows(after).map((row) => ({ ...row, spaceId }));
    const oldPrints = old.map((row) => print({ ...row, spaceId }));
    if (key === undefined) {
      let same = 0;
      while (same < next.length && print(next[same] as Flat) === oldPrints[same]) same += 1;
      const from = before.rowIds.get(table)?.[same];
      if (from !== undefined)
        run.all(`DELETE FROM ${name} WHERE space_id = ? AND rowid >= ?`, [spaceId, from]);
      for (const row of next.slice(same)) insert(run, name, row);
    } else {
      const kept = new Set(next.map((row) => (row as Flat)[key]));
      for (const row of old) {
        const id = row[key] ?? null;
        if (!kept.has(id))
          run.all(`DELETE FROM ${name} WHERE space_id = ? AND ${snake(key)} = ?`, [spaceId, id]);
      }
      const unchanged = new Set(oldPrints);
      for (const row of next) if (!unchanged.has(print(row))) insert(run, name, row);
    }
  }
}

const isThenable = (v: unknown) =>
  typeof v === 'object' && v !== null && typeof Reflect.get(v, 'then') === 'function';

export class SqliteLocalStore implements LocalStore {
  private readonly listeners = new Set<(change: Change) => void>();

  constructor(private readonly db: SqlExecutor) {}

  async read(spaceId: string): Promise<SpaceData> {
    assertSpaceId(spaceId);
    return this.db.transaction((run) => load(run, spaceId).data);
  }

  async transact<T>(
    spaceId: string,
    fn: (draft: SpaceData) => T,
    expectedRevision?: number,
  ): Promise<T> {
    await Promise.resolve(); // a call from inside `fn` must not nest a database transaction
    assertSpaceId(spaceId);
    const { result, revision } = await this.db.transaction((run) => {
      const before = load(run, spaceId);
      if (expectedRevision !== undefined && expectedRevision !== before.data.revision)
        throw new LocalStoreError('revision_conflict');
      const draft = structuredClone(before.data);
      const result = fn(draft);
      if (isThenable(result)) throw new LocalStoreError('async_callback');
      checkCommit(spaceId, before.data, draft);
      save(run, spaceId, before, draft);
      const revision = before.data.revision + 1;
      const { cursor, syncedAt } = draft;
      insert(run, 'sync_cursor', { spaceId, cursor, revision, syncedAt });
      return { result, revision };
    });
    for (const listener of this.listeners)
      queueMicrotask(() => {
        listener({ spaceId, revision });
      });
    return result;
  }

  subscribe(listener: (change: Change) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }
}

// MemoryTrustStore owns the validation: every value in or out goes through a throwaway one.
async function checked<T>(
  put: (memory: MemoryTrustStore) => Promise<unknown>,
  get: (memory: MemoryTrustStore) => Promise<T>,
): Promise<T> {
  const memory = new MemoryTrustStore();
  await put(memory);
  return get(memory);
}
const checkedPin = async (scope: PinScope, pin: Pin) =>
  (await checked(
    (m) => m.pin(scope, pin),
    (m) => m.getPin(scope, pin),
  )) as Pin;
const checkedServer = async (pin: ServerPin) =>
  (await checked(
    (m) => m.pinServer(pin),
    (m) => m.serverPin(pin.serverName),
  )) as ServerPin;
const sameBytes = (a: Uint8Array, b: Uint8Array) => String(a) === String(b);

// A row in another form must throw, never be misread or taken as absent.
export const trustRows = (run: SqlRun, sql: string, ...params: SqlValue[]) =>
  select(run, sql, ...params).map(({ rowVersion, ...row }) => {
    if (rowVersion !== ROW_VERSION) throw new TrustStoreError('invalid');
    return row;
  });
const pinRow = (run: SqlRun, scope: PinScope, u: UserRef) => {
  const sql = 'SELECT * FROM trust_pins WHERE scope = ? AND user_id = ? AND server_name = ?';
  const [row] = trustRows(run, sql, scope, u.userId, u.serverName);
  if (!row) return undefined;
  return { userId: row.userId, serverName: row.serverName, umkPub: row.umkPub } as Pin;
};
const serverRow = (run: SqlRun, name: string) => {
  const [row] = trustRows(run, 'SELECT * FROM trust_server_pins WHERE server_name = ?', name);
  return row as unknown as ServerPin | undefined;
};
const kindRow = (run: SqlRun, spaceId: string) => {
  const [row] = trustRows(run, 'SELECT * FROM trust_space_kinds WHERE space_id = ?', spaceId);
  return row?.kind as SpaceKind | undefined;
};
const obligationRow = (run: SqlRun, id: string) =>
  trustRows(run, 'SELECT * FROM trust_obligations WHERE id = ?', id)[0];

function toObligation(row: Flat): Obligation {
  const { subjectUserId, subjectServerName, chatSpaceId, done, dismissed, ...rest } = row;
  return {
    ...rest,
    ...(subjectUserId !== null && {
      subjectUser: { userId: subjectUserId, serverName: subjectServerName },
    }),
    ...(chatSpaceId !== null && { chatSpaceId }),
    done: done === 1,
    dismissed: dismissed === 1,
  } as Obligation;
}
function writeObligation(run: SqlRun, obligation: Obligation): void {
  const { subjectUser, chatSpaceId, done, dismissed, ...rest } = obligation;
  insert(run, 'trust_obligations', {
    ...rest,
    subjectUserId: subjectUser?.userId ?? null,
    subjectServerName: subjectUser?.serverName ?? null,
    chatSpaceId: chatSpaceId ?? null,
    done: Number(done),
    dismissed: Number(dismissed),
  });
}

// "User data" is everything in this database but the server pins, mirror and queue included.
const USER_TABLES = [
  'trust_certificates',
  ...TABLES.map((t) => t.name),
  'sync_cursor',
  ...TRUST_TABLES.filter((table) => table !== 'trust_server_pins'),
];

export class SqliteTrustStore implements TrustStore {
  constructor(private readonly db: SqlExecutor) {}

  async pin(scope: PinScope, pin: Pin): Promise<PinCheck> {
    const next = await checkedPin(scope, pin);
    const current = await this.db.transaction((run) => {
      const row = pinRow(run, scope, next);
      if (!row) insert(run, 'trust_pins', { scope, ...next });
      return row;
    });
    return checkPin(current && (await checkedPin(scope, current)), next);
  }

  async repin(scope: PinScope, expectedUmkPub: Uint8Array, pin: Pin): Promise<void> {
    const next = await checkedPin(scope, pin);
    await this.db.transaction((run) => {
      const current = pinRow(run, scope, next);
      if (!current || !sameBytes(current.umkPub, expectedUmkPub))
        throw new TrustStoreError('pin_mismatch');
      insert(run, 'trust_pins', { scope, ...next });
    });
  }

  async getPin(scope: PinScope, user: UserRef): Promise<Pin | undefined> {
    const row = await this.db.transaction((run) => pinRow(run, scope, user));
    return row && checkedPin(scope, row);
  }

  // Add-only: what is already held under a key stays.
  private async keep(
    table: string,
    put: (memory: MemoryTrustStore) => Promise<void>,
    rows: (held: SignedEvidence) => Flat[],
  ): Promise<void> {
    const held = await checked(put, (m) => m.signed());
    await this.db.transaction((run) => {
      for (const row of rows(held)) insert(run, table, row, 'keep');
    });
  }

  async addEvidence(copy: RecordEnvelope): Promise<void> {
    await this.keep(
      'trust_evidence',
      (m) => m.addEvidence(copy),
      (held) => held.evidence.map((next) => ({ ...next })),
    );
  }

  async addRevocation(signed: SignedRevocation, umkPub: Uint8Array): Promise<void> {
    await this.keep(
      'trust_revocations',
      (m) => m.addRevocation(signed, umkPub),
      (held) =>
        held.revocations.map(({ revocation, signature, umkPub: admittedBy }) => {
          const cutoffs = JSON.stringify(revocation.cutoffs);
          return { ...revocation, cutoffs, signature, umkPub: admittedBy };
        }),
    );
  }

  async addRotation(signed: SignedRotation): Promise<void> {
    await this.keep(
      'trust_rotations',
      (m) => m.addRotation(signed),
      (held) => held.rotations.map((r) => ({ ...r.rotation, oldSig: r.oldSig, newSig: r.newSig })),
    );
  }

  async signed(): Promise<SignedEvidence> {
    const rows = await this.db.transaction((run) => ({
      evidence: trustRows(run, 'SELECT * FROM trust_evidence'),
      revocations: trustRows(run, 'SELECT * FROM trust_revocations'),
      rotations: trustRows(run, 'SELECT * FROM trust_rotations'),
    }));
    return checked(
      async (m) => {
        for (const row of rows.evidence) await m.addEvidence(row as unknown as RecordEnvelope);
        for (const { signature, cutoffs, umkPub, ...revocation } of rows.revocations)
          await m.addRevocation(
            {
              revocation: { ...revocation, cutoffs: parseJson(cutoffs) },
              signature,
            } as SignedRevocation,
            umkPub as unknown as Uint8Array,
          );
        for (const { oldSig, newSig, ...rotation } of rows.rotations)
          await m.addRotation({ rotation, oldSig, newSig } as unknown as SignedRotation);
      },
      (m) => m.signed(),
    );
  }

  async pinSpaceKind(spaceId: string, kind: SpaceKind) {
    await new MemoryTrustStore().pinSpaceKind(spaceId, kind);
    const held = await this.db.transaction((run) => {
      const current = kindRow(run, spaceId);
      if (current === undefined) insert(run, 'trust_space_kinds', { spaceId, kind });
      return current;
    });
    if (held === undefined) return 'first_use';
    return checked(
      (m) => m.pinSpaceKind(spaceId, held),
      (m) => m.pinSpaceKind(spaceId, kind),
    );
  }

  async spaceKind(spaceId: string): Promise<SpaceKind | undefined> {
    const kind = await this.db.transaction((run) => kindRow(run, spaceId));
    if (kind === undefined) return undefined;
    return checked(
      (m) => m.pinSpaceKind(spaceId, kind),
      (m) => m.spaceKind(spaceId),
    );
  }

  async pinServer(pin: ServerPin): Promise<PinCheck> {
    const next = await checkedServer(pin);
    const held = await this.db.transaction((run) => {
      const current = serverRow(run, next.serverName);
      if (!current) insert(run, 'trust_server_pins', { ...next });
      return current;
    });
    if (!held) return 'first_use';
    return checked(
      (m) => m.pinServer(held),
      (m) => m.pinServer(next),
    );
  }

  async replaceServerPin(pin: ServerPin): Promise<void> {
    const next = await checkedServer(pin);
    await this.db.transaction((run) => {
      insert(run, 'trust_server_pins', { ...next, rowVersion: ROW_VERSION });
    });
  }

  async serverPin(name: string): Promise<ServerPin | undefined> {
    const row = await this.db.transaction((run) => serverRow(run, name));
    return row && checkedServer(row);
  }

  async forgetServer(name: string): Promise<void> {
    await this.db.transaction((run) => {
      run.all('DELETE FROM trust_server_pins WHERE server_name = ?', [name]);
    });
  }

  async addObligation(obligation: Obligation): Promise<boolean> {
    const [next] = await checked(
      (m) => m.addObligation(obligation),
      (m) => m.obligations(),
    );
    return this.db.transaction((run) => {
      if (!next || obligationRow(run, next.id)) return false;
      writeObligation(run, next);
      return true;
    });
  }

  // Compare-and-swap, because the rules are async: `change` runs again if the row moved meanwhile.
  async updateObligation(
    id: string,
    change: (held: Obligation) => ObligationPatch,
  ): Promise<Obligation> {
    for (;;) {
      const row = await this.db.transaction((run) => obligationRow(run, id));
      if (!row) throw new TrustStoreError('unknown_obligation');
      const next = await checked(
        (m) => m.addObligation(toObligation(row)),
        (m) => m.updateObligation(id, change),
      );
      const written = await this.db.transaction((run) => {
        const current = obligationRow(run, id);
        if (!current || print(current) !== print(row)) return false;
        writeObligation(run, next);
        return true;
      });
      if (written) return next;
    }
  }

  async obligations(): Promise<Obligation[]> {
    const rows = await this.db.transaction((run) =>
      trustRows(run, 'SELECT * FROM trust_obligations ORDER BY rowid'),
    );
    return checked(
      async (m) => {
        for (const row of rows) await m.addObligation(toObligation(row));
      },
      (m) => m.obligations(),
    );
  }

  wipeUser(): Promise<void> {
    return this.clear(USER_TABLES);
  }

  wipe(): Promise<void> {
    return this.clear([...USER_TABLES, 'trust_server_pins']);
  }

  private clear(tables: string[]): Promise<void> {
    return this.db.transaction((run) => {
      for (const table of tables) run.all(`DELETE FROM ${table}`);
    });
  }
}

function parseJson(value: unknown): unknown {
  try {
    return JSON.parse(String(value));
  } catch {
    throw new TrustStoreError('invalid');
  }
}
