import { Member } from '@moneta/schema';
import { z } from 'zod';
import { DERIVED_DDL, DERIVED_TABLES } from '../local/derived-ddl.js';
import { checkRevision, ViewEntry, ViewError } from './projection.js';
import type { DerivedStore, SpaceView, ViewUpdate } from './projection.js';
import type { SqlExecutor, SqlRun, SqlValue } from './sqlite-mirror.js';

const Id = z.uuid();
const Metadata = z.object({
  revision: z.number().int().nonnegative(),
  members: z.array(Member),
  newerFormat: z.array(Id),
  pendingGaps: z.array(Id),
});
const decodeJson = (row: unknown): unknown =>
  JSON.parse(z.object({ data: z.string() }).parse(row).data);
const ddl =
  DERIVED_DDL +
  `
CREATE TABLE view_metadata (space_id TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT;
CREATE TABLE view_entries (
  space_id TEXT NOT NULL, record_id TEXT NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY (space_id, record_id)
) STRICT;`;

function insert(run: SqlRun, table: string, row: Record<string, SqlValue | undefined>) {
  const columns = Object.keys(row).map((key) =>
    key.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase()),
  );
  run.all(
    `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
    Object.values(row).map((value) => value ?? null),
  );
}

function clear(run: SqlRun, spaceId: string) {
  for (const table of [...DERIVED_TABLES, 'view_metadata', 'view_entries'])
    run.all(`DELETE FROM ${table} WHERE space_id = ?`, [spaceId]);
}

function remove(run: SqlRun, spaceId: string, recordId: string) {
  for (const table of [...DERIVED_TABLES.filter((t) => t !== 'members'), 'view_entries'])
    run.all(`DELETE FROM ${table} WHERE space_id = ? AND record_id = ?`, [spaceId, recordId]);
}

function put(run: SqlRun, spaceId: string, input: ViewEntry) {
  const entry = ViewEntry.parse(input);
  const { payload: p, recordId, author, seq } = entry;
  const key = { spaceId, recordId };
  insert(run, 'view_entries', { ...key, data: JSON.stringify(entry) });
  // Snapshot eligibility and opening sealed balances belong to the wallet-view calculation.
  if (p.kind === 'opening_snapshot') return;
  if (p.kind === 'transaction') {
    const { kind, attachments, ...fields } = p;
    insert(run, 'tx', { ...key, ...fields });
  } else if (p.kind === 'message') {
    const { kind, attachments, mentions, ...fields } = p;
    insert(run, 'messages', {
      ...key,
      ...fields,
      seq,
      authorUserId: author.userId,
      authorServerName: author.serverName,
    });
  } else {
    const { kind, ...fields } = p;
    insert(run, kind, { ...key, ...fields });
  }
}

function metadata(run: SqlRun, spaceId: string) {
  const [row] = run.all('SELECT data FROM view_metadata WHERE space_id = ?', [spaceId]);
  return row === undefined ? undefined : Metadata.parse(decodeJson(row));
}

function saveMetadata(run: SqlRun, spaceId: string, view: Omit<SpaceView, 'records'>) {
  const meta = Metadata.parse({
    ...view,
    newerFormat: [...view.newerFormat],
    pendingGaps: [...view.pendingGaps],
  });
  run.all('DELETE FROM members WHERE space_id = ?', [spaceId]);
  for (const m of meta.members) insert(run, 'members', { spaceId, ...m });
  run.all(
    'INSERT INTO view_metadata VALUES (?, ?) ON CONFLICT(space_id) DO UPDATE SET data = excluded.data',
    [spaceId, JSON.stringify(meta)],
  );
}

// The caller provides a dedicated disposable database, never the durable web mirror.
export class SqliteDerivedStore implements DerivedStore {
  private tail: Promise<unknown> = Promise.resolve();
  private readonly invalid = new Set<string>();

  private constructor(private readonly db: SqlExecutor) {}

  static async open(db: SqlExecutor): Promise<SqliteDerivedStore> {
    await db.transaction((run) => {
      run.exec(ddl);
    });
    return new SqliteDerivedStore(db);
  }

  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const next = this.tail.then(work, work);
    this.tail = next;
    return next;
  }

  private write(spaceId: string, work: (run: SqlRun) => void): Promise<void> {
    return this.serialize(async () => {
      try {
        await this.db.transaction(work);
        this.invalid.delete(spaceId);
      } catch (error) {
        if (error instanceof ViewError && error.code === 'stale_revision') throw error;
        this.invalid.add(spaceId);
        try {
          await this.db.transaction((run) => {
            clear(run, spaceId);
          });
        } catch (cleanupError) {
          throw new AggregateError([error, cleanupError], 'derived view invalidation failed');
        }
        throw error;
      }
    });
  }

  private query<T>(work: (run: SqlRun) => T): Promise<T> {
    return this.serialize(() => this.db.transaction(work));
  }

  read(spaceId: string): Promise<SpaceView | undefined> {
    return this.query((run) => {
      if (this.invalid.has(spaceId)) return undefined;
      const meta = metadata(run, spaceId);
      if (!meta) return undefined;
      const records = new Map<string, ViewEntry>();
      for (const row of run.all('SELECT data FROM view_entries WHERE space_id = ?', [spaceId])) {
        const entry = ViewEntry.parse(decodeJson(row));
        records.set(entry.recordId, entry);
      }
      return {
        ...meta,
        records,
        ...{ newerFormat: new Set(meta.newerFormat), pendingGaps: new Set(meta.pendingGaps) },
      };
    });
  }

  replaceSpace(spaceId: string, view: SpaceView): Promise<void> {
    return this.write(spaceId, (run) => {
      if (!this.invalid.has(spaceId))
        checkRevision(metadata(run, spaceId)?.revision, view.revision);
      clear(run, spaceId);
      for (const [id, entry] of view.records) {
        if (id !== entry.recordId) throw new ViewError('key_mismatch');
        put(run, spaceId, entry);
      }
      saveMetadata(run, spaceId, view);
    });
  }

  applyVerified(spaceId: string, update: ViewUpdate): Promise<void> {
    return this.write(spaceId, (run) => {
      const held = metadata(run, spaceId);
      if (!held || this.invalid.has(spaceId)) throw new ViewError('not_built');
      checkRevision(held.revision, update.revision);
      for (const id of update.remove) remove(run, spaceId, Id.parse(id));
      for (const entry of update.put) {
        remove(run, spaceId, entry.recordId);
        put(run, spaceId, entry);
      }
      saveMetadata(run, spaceId, {
        ...update,
        members: update.members ?? held.members,
      });
    });
  }

  invalidate(spaceId: string): Promise<void> {
    return this.write(spaceId, (run) => {
      clear(run, spaceId);
    });
  }

  search(spaceId: string, query: string): Promise<string[]> {
    return this.query((run) => {
      if (this.invalid.has(spaceId) || !metadata(run, spaceId)) return [];
      const phrase = z.string().parse(query).trim();
      if (!phrase) return [];
      const match = '"' + phrase.replaceAll('"', '""') + '"';
      const matches = ['tx', 'messages'].flatMap((table) =>
        run.all(
          `SELECT record_id FROM ${table} WHERE space_id = ? AND id IN (SELECT rowid FROM ${table}_fts(?))`,
          [spaceId, match],
        ),
      );
      return matches.map((row) => z.object({ record_id: Id }).parse(row).record_id).sort();
    });
  }
}
