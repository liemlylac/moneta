import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, expect, it } from 'vitest';
import { clearResyncCursor, MIRROR_DDL_V1 } from './mirror-ddl.js';

const SPACE = '00000000-0000-0000-0000-000000000001';
const OTHER = '00000000-0000-0000-0000-000000000002';
const user = { user_id: 'u_a', server_name: 'example.org' };
const record = { space_id: SPACE, record_id: OTHER, author_device_id: SPACE, version: 1 };
const hash = new Uint8Array(32);
const signature = new Uint8Array(64);
const envelope = {
  ...record,
  epoch: 0,
  schema_version: 1,
  format: 2,
  dev_seq: 1,
  prev_hash: hash,
  nonce: new Uint8Array(24),
  signature,
};
const full = { ...envelope, ciphertext: new Uint8Array(272) };
const stub = { ...envelope, seq: 1, received_at: 3, ciphertext: null, ciphertext_hash: hash };

const fixtures = {
  records_enc: {
    ...full,
    seq: null,
    updated_at: null,
    deleted_at: null,
    dirty: 1,
    state: 'verified',
    received_at: 3,
  },
  records_rejected: {
    space_id: SPACE,
    rejection_id: 'local-1',
    record_id: null,
    seq: null,
    author_device_id: null,
    received_at: 3,
    reason: 'malformed',
  },
  record_versions: record,
  sync_cursor: { space_id: SPACE, cursor: 7, revision: 1, synced_at: 9 },
  signed_evidence: { ...stub, evidence_id: null },
  records_deferred: { ...full, deferred_id: null, seq: 2, received_at: 3 },
  applied_heads: { space_id: SPACE, record_id: OTHER, version: 1, epoch: 0, hash: 'head' },
  device_counters: { space_id: SPACE, device_id: SPACE, dev_seq: 1, prev_hash: hash },
  stub_badges: { ...record, dev_seq: 1 },
  trust_pins: { ...user, scope: 'contact', umk_pub: hash },
  trust_evidence: full,
  trust_revocations: {
    ...user,
    device_id: SPACE,
    reason: 'retired',
    revoked_at: 1,
    cutoffs: '[]',
    signature,
    umk_pub: hash,
  },
  trust_rotations: {
    ...user,
    old_umk_pub: hash,
    new_umk_pub: hash,
    new_uek_pub: hash,
    old_sig: signature,
    new_sig: signature,
  },
  trust_space_kinds: { space_id: SPACE, kind: 'ledger' },
  trust_server_pins: { server_name: user.server_name, server_key: hash, discovery: '{}' },
  trust_obligations: {
    id: 'one',
    space_id: SPACE,
    trigger: 'member_left',
    action: 'remove',
    subject_user_id: user.user_id,
    subject_server_name: user.server_name,
    chat_space_id: OTHER,
    observed_epoch: 0,
    attempts: 0,
    batch_id: null,
    done: 1,
    dismissed: 0,
  },
} satisfies Record<string, Record<string, SQLInputValue>>;

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function open() {
  const db = new DatabaseSync(':memory:');
  cleanups.push(db.close.bind(db));
  db.exec(MIRROR_DDL_V1);
  return db;
}

function insert(
  db: DatabaseSync,
  table: keyof typeof fixtures,
  overrides: Record<string, SQLInputValue> = {},
) {
  const row = { ...fixtures[table], ...overrides };
  const columns = Object.keys(row);
  return db
    .prepare(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
    )
    .run(...Object.values(row));
}

it('creates only the expected strict tables and columns, and indexes replay and receipt time', () => {
  const db = open();
  const tables = db
    .prepare("SELECT name, strict FROM pragma_table_list WHERE name NOT LIKE 'sqlite%'")
    .all();
  expect(tables.map((t) => t['name']).sort()).toEqual(Object.keys(fixtures).sort());
  const columns = db.prepare('SELECT name FROM pragma_table_info(?) ORDER BY name');
  for (const [name, row] of Object.entries(fixtures)) {
    expect(tables.find((t) => t['name'] === name)?.['strict']).toBe(1);
    expect(columns.all(name).map((c) => c['name'])).toEqual(Object.keys(row).sort());
  }
  const index = db.prepare('SELECT name FROM pragma_index_info(?) ORDER BY seqno');
  for (const [name, columns] of Object.entries({
    records_enc_space_seq: ['space_id', 'seq'],
    records_rejected_space_received: ['space_id', 'received_at'],
    signed_evidence_space_device: ['space_id', 'author_device_id', 'dev_seq'],
    signed_evidence_space_seq: ['space_id', 'seq'],
    records_deferred_space_seq: ['space_id', 'seq'],
  }))
    expect(index.all(name).map((c) => c['name'])).toEqual(columns);
  const primaryKey = db.prepare('SELECT name FROM pragma_table_info(?) WHERE pk > 0 ORDER BY pk');
  const expectedPrimaryKeys = {
    records_enc: ['space_id', 'record_id'],
    records_rejected: ['space_id', 'rejection_id'],
    record_versions: ['space_id', 'record_id'],
    sync_cursor: ['space_id'],
    signed_evidence: ['evidence_id'],
    records_deferred: ['deferred_id'],
    applied_heads: ['space_id', 'epoch'],
    device_counters: ['space_id', 'device_id'],
    stub_badges: ['space_id', 'record_id', 'version', 'author_device_id', 'dev_seq'],
    trust_pins: ['scope', 'user_id', 'server_name'],
    trust_evidence: ['space_id', 'record_id', 'version', 'author_device_id', 'signature'],
    trust_revocations: ['user_id', 'server_name', 'signature', 'umk_pub'],
    trust_rotations: ['user_id', 'server_name', 'old_sig', 'new_sig'],
    trust_space_kinds: ['space_id'],
    trust_server_pins: ['server_name'],
    trust_obligations: ['id'],
  } satisfies Record<keyof typeof fixtures, string[]>;
  for (const [name, columns] of Object.entries(expectedPrimaryKeys)) {
    expect(primaryKey.all(name).map((c) => c['name'])).toEqual(columns);
  }
  const columnFlags = db.prepare(
    'SELECT "notnull", dflt_value FROM pragma_table_info(?) WHERE name = ?',
  );
  expect(columnFlags.get('records_enc', 'dirty')).toEqual({ notnull: 1, dflt_value: '0' });
  for (const table of ['records_enc', 'signed_evidence', 'records_deferred', 'trust_evidence']) {
    expect(columnFlags.get(table, 'nonce')).toEqual({ notnull: 1, dflt_value: null });
  }
});

it('stores pre-epoch timestamp hints and a rejection at sequence zero', () => {
  const db = open();
  insert(db, 'records_enc', { updated_at: -1, deleted_at: -1 });
  insert(db, 'records_rejected', { seq: 0 });
  expect(db.prepare('SELECT updated_at, deleted_at FROM records_enc').get()).toEqual({
    updated_at: -1,
    deleted_at: -1,
  });
  expect(db.prepare('SELECT seq FROM records_rejected').get()).toEqual({ seq: 0 });
});

it('reopens with distinct evidence, malformed rejections and one winner and guard per space', () => {
  const dir = mkdtempSync(join(tmpdir(), 'moneta-mirror-'));
  cleanups.push(rmSync.bind(null, dir, { recursive: true }));
  const path = join(dir, 'mirror.sqlite');
  const db = new DatabaseSync(path);
  try {
    db.exec(MIRROR_DDL_V1);
    insert(db, 'records_enc');
    expect(() => insert(db, 'records_enc', { version: 2 })).toThrow('UNIQUE');
    insert(db, 'records_enc', { space_id: OTHER });
    insert(db, 'record_versions');
    insert(db, 'record_versions', { space_id: OTHER, version: 2 });
    insert(db, 'device_counters');
    insert(db, 'signed_evidence');
    insert(db, 'signed_evidence', { ciphertext_hash: new Uint8Array(32).fill(1) });
    insert(db, 'signed_evidence', { ciphertext_hash: null, ciphertext: full.ciphertext });
    insert(db, 'records_rejected');
    insert(db, 'records_rejected', { rejection_id: 'local-2' });
  } finally {
    db.close();
  }

  const reopened = new DatabaseSync(path);
  cleanups.push(reopened.close.bind(reopened));
  const guards = reopened.prepare('SELECT version FROM record_versions ORDER BY space_id').all();
  expect(guards.map((r) => r['version'])).toEqual([1, 2]);
  const counter = reopened.prepare('SELECT dev_seq, prev_hash FROM device_counters').get();
  expect(counter).toEqual({ dev_seq: 1, prev_hash: hash });
  const evidence = reopened
    .prepare('SELECT ciphertext_hash FROM signed_evidence ORDER BY evidence_id')
    .all();
  expect(evidence.map((r) => r['ciphertext_hash'])).toEqual([
    hash,
    new Uint8Array(32).fill(1),
    null,
  ]);
  const rejected = reopened.prepare('SELECT * FROM records_rejected ORDER BY rejection_id').all();
  const malformed = fixtures.records_rejected;
  expect(rejected).toEqual([malformed, { ...malformed, rejection_id: 'local-2' }]);
  expect(() => insert(reopened, 'record_versions')).toThrow('UNIQUE');
});

it('accepts each held state and rejects invalid states, envelopes and metadata', () => {
  const db = open();
  for (const state of [
    'verified',
    'pending_key',
    'hidden',
    'newer_format',
    'superseded',
    'skipped',
  ]) {
    insert(db, 'records_enc', { record_id: state, state });
  }
  for (const bad of [
    { state: 'invalid' },
    { prev_hash: new Uint8Array() },
    { seq: -1 },
    { updated_at: Number.MIN_SAFE_INTEGER - 1 },
    { deleted_at: Number.MAX_SAFE_INTEGER + 1 },
    { format: 0 },
    { version: 2 ** 31 },
    { received_at: 1.5 },
  ]) {
    expect(() => insert(db, 'records_enc', bad)).toThrow();
  }
  expect(() => insert(db, 'signed_evidence', { ciphertext_hash: null })).toThrow('CHECK');
  expect(() => insert(db, 'signed_evidence', { ciphertext: full.ciphertext })).toThrow('CHECK');
  expect(() => insert(db, 'records_rejected', { reason: 'server input' })).toThrow('CHECK');
  expect(() => insert(db, 'records_rejected', { seq: -1 })).toThrow('CHECK');
  expect(() => insert(db, 'trust_obligations', { subject_server_name: null })).toThrow('CHECK');
});

it('resets replay for one space while preserving every other table, even on failure', () => {
  const db = open();
  const tables = Object.keys(fixtures) as (keyof typeof fixtures)[];
  for (const table of tables) insert(db, table);
  insert(db, 'sync_cursor', { space_id: OTHER });
  const snapshot = () =>
    tables
      .filter((name) => name !== 'sync_cursor')
      .map((name) => db.prepare(`SELECT * FROM ${name}`).all());
  const before = snapshot();
  const readCursor = () => db.prepare('SELECT * FROM sync_cursor ORDER BY space_id').all();
  const original = readCursor();
  expect(clearResyncCursor.bind(null, db, "' OR 1 = 1")).toThrow('local store: invalid_space');
  db.exec(
    "CREATE TRIGGER stop BEFORE UPDATE ON sync_cursor BEGIN SELECT raise(ABORT, 'stop'); END",
  );
  expect(clearResyncCursor.bind(null, db, SPACE)).toThrow('stop');
  expect(readCursor()).toEqual(original);
  db.exec('DROP TRIGGER stop');
  clearResyncCursor(db, SPACE);
  expect(readCursor()).toEqual([
    { space_id: SPACE, cursor: 0, revision: 2, synced_at: null },
    { space_id: OTHER, cursor: 7, revision: 1, synced_at: 9 },
  ]);
  expect(snapshot()).toEqual(before);
});
