import { DatabaseSync } from 'node:sqlite';
import type { SqlExecutor } from '../../src/sync/sqlite-mirror.js';

// Test only: lives outside src so that no browser entry point can reach node:sqlite.
export function openNodeSqlite(path: string, busyTimeoutMs = 1000) {
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA busy_timeout = ${String(busyTimeoutMs)}`);
  const executor: SqlExecutor = {
    async transaction(work) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = work({
          all: (sql, params = []) => db.prepare(sql).all(...params),
          exec: (script) => {
            db.exec(script);
          },
        });
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return {
    ...executor,
    db,
    close: () => {
      db.close();
    },
  };
}
