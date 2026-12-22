import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { clearDerivedSpace, DERIVED_DDL, DERIVED_TABLES } from './derived-ddl.js';

type Row = Record<string, string | number | bigint | null>;
const MAX = Number.MAX_SAFE_INTEGER;

// Synthetic rows as the pipeline would derive them from a verified mirror.
const tx = {
  record_id: 'r1',
  amount: -150,
  currency: 'VND',
  occurred_at: 5,
  note: 'pho',
  merchant: 'Lan',
};
const message = {
  record_id: 'r1',
  author_user_id: 'u_ab',
  author_server_name: 'a.example',
  sent_at: 5,
  body: 'hello there',
};
const FIXTURES: Record<(typeof DERIVED_TABLES)[number], Row> = {
  tx,
  messages: message,
  members: { user_id: 'u_ab', server_name: 'a.example', role: 'admin' },
  wallet_meta: { record_id: 'r1', name: 'Home', base_currency: 'VND' },
  category: { record_id: 'r1', name: 'Food' },
  budget: { record_id: 'r1', amount: 10, currency: 'VND', period: 'weekly' },
  balance_input: { record_id: 'r1', kind: 'opening_snapshot', currency: 'VND', amount: 7 },
};

function open() {
  const db = new DatabaseSync(':memory:');
  db.exec(DERIVED_DDL);
  const insert = (table: string, row: Row, verb = 'INSERT') => {
    const columns = Object.keys(row);
    const marks = columns.map(() => '?').join(', ');
    db.prepare(`${verb} INTO ${table} (${columns.join(', ')}) VALUES (${marks})`).run(
      ...Object.values(row),
    );
  };
  const fill = (space: string) => {
    for (const name of DERIVED_TABLES) insert(name, { space_id: space, ...FIXTURES[name] });
  };
  const count = (name: string, space: string) =>
    db.prepare(`SELECT count(*) AS n FROM ${name} WHERE space_id = ?`).get(space)?.['n'];
  const search = (name: 'tx' | 'messages', word: string) =>
    db
      .prepare(
        `SELECT space_id FROM ${name} WHERE id IN (SELECT rowid FROM ${name}_fts(?)) ORDER BY 1`,
      )
      .all(word)
      .map((row) => row['space_id']);
  const checkIndexes = () => {
    for (const name of ['tx_fts', 'messages_fts']) {
      db.exec(`INSERT INTO ${name} (${name}, rank) VALUES ('integrity-check', 1)`);
    }
  };
  return { db, insert, fill, count, search, checkIndexes };
}

describe('derived tables', () => {
  it('lists every table of the DDL, all strict', () => {
    const { db } = open();
    const tables = db
      .prepare(
        "SELECT name, strict FROM pragma_table_list WHERE schema = 'main' AND type = 'table' AND name NOT LIKE 'sqlite%'",
      )
      .all();
    expect(tables.map((t) => t['name']).sort()).toEqual([...DERIVED_TABLES].sort());
    expect(tables.every((t) => t['strict'] === 1)).toBe(true);
    const indexes = db
      .prepare("SELECT name FROM sqlite_schema WHERE type = 'index' AND sql IS NOT NULL ORDER BY 1")
      .all();
    expect(indexes.map((i) => i['name'])).toEqual([
      'messages_space_date',
      'messages_space_seq',
      'tx_space_date',
    ]);
    expect(DERIVED_DDL).not.toMatch(/ATTACH|\bREAL\b|FLOAT/i);
  });

  it('keys rows by space and record', () => {
    const { fill, insert, count } = open();
    fill('s1');
    fill('s2');
    for (const name of DERIVED_TABLES) {
      expect([count(name, 's1'), count(name, 's2')]).toEqual([1, 1]);
      expect(() => {
        insert(name, { space_id: 's1', ...FIXTURES[name] });
      }).toThrow('UNIQUE');
    }
    insert('balance_input', { space_id: 's1', ...FIXTURES.balance_input, currency: 'USD' });
  });

  it.each(['tx', 'budget', 'balance_input'] as const)(
    'keeps %s amounts integral and safe',
    (name) => {
      const { insert } = open();
      const put = (space: string, amount: number | bigint | string) => () => {
        insert(name, { space_id: space, ...FIXTURES[name], amount });
      };
      put('max', MAX)();
      put('min', -MAX)();
      for (const bad of [1.5, BigInt(MAX) + 1n, -BigInt(MAX) - 1n, 'ten'])
        expect(put('bad', bad)).toThrow();
    },
  );

  it.each([
    ['tx', { occurred_at: -1 }],
    ['tx', { occurred_at: 1.5 }],
    ['tx', { currency: 'vnd' }],
    ['messages', { sent_at: -1 }],
    ['messages', { seq: 0 }],
    ['members', { role: 'owner' }],
    ['tx', { fx_rate_micro: 2 ** 53 }],
    ['members', { history_from: -1 }],
    ['wallet_meta', { base_currency: 'DONG' }],
    ['budget', { period: 'daily' }],
    ['balance_input', { kind: 'transaction' }],
    ['balance_input', { at: -1 }],
    ['balance_input', { at: 2 ** 53 }],
    ['messages', { seq: 2 ** 53 }],
  ] as const)('refuses %s %o', (name, bad) => {
    const { insert } = open();
    expect(() => {
      insert(name, { space_id: 's1', ...FIXTURES[name], ...bad });
    }).toThrow();
  });

  it('keeps both search indexes in step with updates, replacements and removals', () => {
    const { db, fill, insert, search, checkIndexes } = open();
    fill('s1');
    fill('s2');
    expect([search('tx', 'pho'), search('tx', 'Lan'), search('messages', 'hello')]).toEqual([
      ['s1', 's2'],
      ['s1', 's2'],
      ['s1', 's2'],
    ]);
    db.exec("UPDATE tx SET note = 'banh', merchant = 'Hoa' WHERE space_id = 's1'");
    db.exec("UPDATE messages SET body = 'bye' WHERE space_id = 's1'");
    expect([search('tx', 'pho'), search('tx', 'banh'), search('tx', 'Hoa')]).toEqual([
      ['s2'],
      ['s1'],
      ['s1'],
    ]);
    expect([search('messages', 'hello'), search('messages', 'bye')]).toEqual([['s2'], ['s1']]);
    insert('tx', { space_id: 's2', ...tx, note: 'com' }, 'INSERT OR REPLACE');
    expect([search('tx', 'pho'), search('tx', 'com')]).toEqual([[], ['s2']]);
    checkIndexes();
    db.exec("DELETE FROM tx WHERE space_id = 's1'");
    db.exec("DELETE FROM messages WHERE space_id = 's1'");
    expect([search('tx', 'banh'), search('messages', 'bye')]).toEqual([[], []]);
    checkIndexes();
  });

  it('clears and rebuilds one space without touching another', () => {
    const { db, fill, count, search, checkIndexes } = open();
    fill('s1');
    fill('s2');
    clearDerivedSpace(db, 's1');
    for (const name of DERIVED_TABLES)
      expect([count(name, 's1'), count(name, 's2')]).toEqual([0, 1]);
    expect(search('tx', 'pho')).toEqual(['s2']);
    checkIndexes();
    fill('s1');
    expect(search('messages', 'hello')).toEqual(['s1', 's2']);
  });

  it('clears nothing and rethrows when one table fails', () => {
    const { db, fill, count, search, checkIndexes } = open();
    fill('s1');
    db.exec("CREATE TRIGGER stop BEFORE DELETE ON budget BEGIN SELECT raise(ABORT, 'stop'); END");
    expect(() => {
      clearDerivedSpace(db, 's1');
    }).toThrow('stop');
    expect([count('tx', 's1'), search('tx', 'pho'), db.isTransaction]).toEqual([1, ['s1'], false]);
    checkIndexes();
  });
});
