/*
 * Layer 2 (INVARIANT #9): decrypted, droppable, rebuilt from records_enc. Apply only to an
 * in-memory database (web) or an encrypted one (SQLCipher), never to the durable web database.
 */

export interface DerivedDatabase {
  exec(sql: string): void;
  prepare(sql: string): { run(spaceId: string): unknown };
}

const MAX = String(Number.MAX_SAFE_INTEGER);
// STRICT alone still takes 2.0 as 2; the range keeps what JavaScript can read back exactly.
const money = (column: string) =>
  `${column} INTEGER NOT NULL CHECK (${column} BETWEEN -${MAX} AND ${MAX})`;
const time = (column: string) =>
  `${column} INTEGER NOT NULL CHECK (${column} BETWEEN 0 AND ${MAX})`;
const currency = (column: string) =>
  `${column} TEXT NOT NULL CHECK (${column} GLOB '[A-Z][A-Z][A-Z]')`;
const KEY = 'space_id TEXT NOT NULL, record_id TEXT NOT NULL';

const table = (name: string, columns: string[], key = 'space_id, record_id') =>
  `CREATE TABLE ${name} (${[...columns, `UNIQUE (${key})`].join(', ')}) STRICT;`;

// External-content FTS keeps no copy of its own, so every change has to be mirrored by hand.
const fts = (name: string, columns: string[]) => {
  const list = columns.join(', ');
  const row = (ref: string) => [`${ref}.id`, ...columns.map((c) => `${ref}.${c}`)].join(', ');
  const add = `INSERT INTO ${name}_fts (rowid, ${list}) VALUES (${row('new')});`;
  const remove = `INSERT INTO ${name}_fts (${name}_fts, rowid, ${list}) VALUES ('delete', ${row('old')});`;
  return `CREATE VIRTUAL TABLE ${name}_fts USING fts5(${list}, content='${name}', content_rowid='id');
CREATE TRIGGER ${name}_ai AFTER INSERT ON ${name} BEGIN ${add} END;
CREATE TRIGGER ${name}_ad AFTER DELETE ON ${name} BEGIN ${remove} END;
CREATE TRIGGER ${name}_au AFTER UPDATE ON ${name} BEGIN ${remove} ${add} END;`;
};

export const DERIVED_TABLES = [
  'tx',
  'messages',
  'members',
  'wallet_meta',
  'category',
  'budget',
  'balance_input',
] as const;

export const DERIVED_DDL = [
  // Without it INSERT OR REPLACE skips the delete trigger and leaves the old words searchable.
  'PRAGMA recursive_triggers = ON;',
  // An explicit id: FTS rows point at it, and an implicit rowid may move on VACUUM.
  table('tx', [
    'id INTEGER PRIMARY KEY',
    KEY,
    money('amount'),
    currency('currency'),
    `fx_rate_micro INTEGER CHECK (fx_rate_micro BETWEEN -${MAX} AND ${MAX})`,
    time('occurred_at'),
    'category_id TEXT',
    'note TEXT',
    'merchant TEXT',
  ]),
  'CREATE INDEX tx_space_date ON tx (space_id, occurred_at);',
  fts('tx', ['note', 'merchant']),
  table('messages', [
    'id INTEGER PRIMARY KEY',
    KEY,
    'author_user_id TEXT NOT NULL',
    'author_server_name TEXT NOT NULL',
    // Display order; NULL until the server has stored the record.
    `seq INTEGER CHECK (seq BETWEEN 1 AND ${MAX})`,
    time('sent_at'),
    'body TEXT NOT NULL',
    'reply_to TEXT',
    'tx_ref TEXT',
  ]),
  'CREATE INDEX messages_space_date ON messages (space_id, sent_at);',
  'CREATE INDEX messages_space_seq ON messages (space_id, seq);',
  fts('messages', ['body']),
  table(
    'members',
    [
      'space_id TEXT NOT NULL',
      'user_id TEXT NOT NULL',
      'server_name TEXT NOT NULL',
      "role TEXT NOT NULL CHECK (role IN ('admin', 'member'))",
      'history_from INTEGER CHECK (history_from BETWEEN 0 AND 2147483647)',
    ],
    'space_id, user_id, server_name',
  ),
  table('wallet_meta', [KEY, 'name TEXT NOT NULL', currency('base_currency')]),
  table('category', [KEY, 'name TEXT NOT NULL', 'icon TEXT', 'color TEXT']),
  table('budget', [
    KEY,
    'category_id TEXT',
    money('amount'),
    currency('currency'),
    "period TEXT NOT NULL CHECK (period IN ('weekly', 'monthly'))",
  ]),
  // Everything a balance needs besides tx: an opening snapshot has one row per currency.
  table(
    'balance_input',
    [
      KEY,
      "kind TEXT NOT NULL CHECK (kind IN ('opening_snapshot', 'balance_adjustment'))",
      currency('currency'),
      money('amount'),
      `at INTEGER CHECK (at BETWEEN 0 AND ${MAX})`,
    ],
    'space_id, record_id, currency',
  ),
].join('\n');

/** Removes one space, all or nothing, so that it can be rebuilt without touching the others. */
export function clearDerivedSpace(db: DerivedDatabase, spaceId: string): void {
  db.exec('SAVEPOINT clear_space');
  try {
    for (const name of DERIVED_TABLES) {
      db.prepare(`DELETE FROM ${name} WHERE space_id = ?`).run(spaceId);
    }
  } catch (error) {
    db.exec('ROLLBACK TO clear_space; RELEASE clear_space');
    throw error;
  }
  db.exec('RELEASE clear_space');
}
