import { MAX_VERSION } from '@moneta/crypto';
import { z } from 'zod';
import type { HeldState } from './local-store.js';

const MAX = String(Number.MAX_SAFE_INTEGER);
const integer = (name: string, min = 0, max = MAX, nullable = false) =>
  `${name} INTEGER${nullable ? '' : ' NOT NULL'} CHECK (${name} BETWEEN ${String(min)} AND ${max})`;
const optionalInt = (name: string, min = 0) => integer(name, min, MAX, true);
const version = integer('version', 1, String(MAX_VERSION));
const bytes = (name: string, size: number, nullable = false) =>
  `${name} BLOB${nullable ? '' : ' NOT NULL'} CHECK (length(${name}) = ${String(size)})`;
const flag = (name: string) => integer(name, 0, '1');

const space = 'space_id TEXT NOT NULL';
const record = 'record_id TEXT NOT NULL';
const device = 'author_device_id TEXT NOT NULL';
const identity = 'user_id TEXT NOT NULL, server_name TEXT NOT NULL';
const signature = bytes('signature', 64);
const header = [
  `${space}, ${record}, ${device}, ${version}`,
  integer('epoch'),
  integer('schema_version', 0, '32767'),
  integer('format', 1, '32767'),
  integer('dev_seq', 1),
  `${bytes('prev_hash', 32)}, ${bytes('nonce', 24)}, ${signature}`,
].join(', ');
const states: Record<HeldState, true> = {
  verified: true,
  pending_key: true,
  hidden: true,
  newer_format: true,
  superseded: true,
  skipped: true,
};
const heldState = `state TEXT NOT NULL CHECK (state IN ('${Object.keys(states).join("', '")}'))`;
const receivedAt = integer('received_at');
const ciphertext = 'ciphertext BLOB NOT NULL';

// The adapter applies this migration once, in its own versioned transaction.
export const MIRROR_DDL_V1 = `
CREATE TABLE records_enc (
  ${header}, ${ciphertext}, ${optionalInt('seq', 1)},
  ${optionalInt('updated_at')}, ${optionalInt('deleted_at')},
  ${flag('dirty')} DEFAULT 0, ${heldState}, ${receivedAt},
  PRIMARY KEY (space_id, record_id)
) STRICT;
CREATE INDEX records_enc_space_seq ON records_enc (space_id, seq);
CREATE TABLE records_rejected (
  ${space}, rejection_id TEXT NOT NULL, record_id TEXT, author_device_id TEXT,
  ${optionalInt('seq', 1)}, ${receivedAt},
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 64
    AND reason GLOB '[a-z]*' AND reason NOT GLOB '*[^a-z0-9_]*'),
  PRIMARY KEY (space_id, rejection_id)
) STRICT;
CREATE INDEX records_rejected_space_received ON records_rejected (space_id, received_at);
CREATE TABLE record_versions (
  ${space}, ${record}, ${device}, ${version}, PRIMARY KEY (space_id, record_id)
) STRICT;
CREATE TABLE sync_cursor (
  space_id TEXT PRIMARY KEY NOT NULL, ${integer('cursor')},
  ${integer('revision')}, ${optionalInt('synced_at')}
) STRICT;
CREATE TABLE signed_evidence (
  evidence_id INTEGER PRIMARY KEY, ${header}, ${integer('seq', 1)}, ${receivedAt},
  ciphertext BLOB, ${bytes('ciphertext_hash', 32, true)},
  CHECK ((ciphertext IS NULL) <> (ciphertext_hash IS NULL))
) STRICT;
CREATE INDEX signed_evidence_space_seq ON signed_evidence (space_id, seq);
CREATE INDEX signed_evidence_space_device ON signed_evidence (space_id, author_device_id, dev_seq);
CREATE TABLE records_deferred (
  deferred_id INTEGER PRIMARY KEY, ${header}, ${ciphertext}, ${integer('seq', 1)}, ${receivedAt}
) STRICT;
CREATE INDEX records_deferred_space_seq ON records_deferred (space_id, seq);
CREATE TABLE applied_heads (
  ${space}, ${integer('epoch')}, ${record}, ${version}, hash TEXT NOT NULL,
  PRIMARY KEY (space_id, epoch)
) STRICT;
CREATE TABLE device_counters (
  ${space}, device_id TEXT NOT NULL, ${integer('dev_seq')}, ${bytes('prev_hash', 32)},
  PRIMARY KEY (space_id, device_id)
) STRICT;
CREATE TABLE stub_badges (
  ${space}, ${record}, ${version}, ${device}, ${integer('dev_seq', 1)},
  PRIMARY KEY (space_id, record_id, version, author_device_id, dev_seq)
) STRICT;

-- Trust belongs to the signed-in user's database. Server pins can outlive wipeUser.
CREATE TABLE trust_pins (
  ${identity}, scope TEXT NOT NULL CHECK (scope IN ('own', 'contact')), ${bytes('umk_pub', 32)},
  PRIMARY KEY (scope, user_id, server_name)
) STRICT;
CREATE TABLE trust_evidence (
  ${header}, ${ciphertext},
  PRIMARY KEY (space_id, record_id, version, author_device_id, signature)
) STRICT;
CREATE TABLE trust_revocations (
  ${identity}, device_id TEXT NOT NULL, reason TEXT NOT NULL CHECK (reason IN ('retired', 'compromised')),
  ${integer('revoked_at')}, cutoffs TEXT NOT NULL, ${signature},
  PRIMARY KEY (user_id, server_name, signature)
) STRICT;
CREATE TABLE trust_rotations (
  ${identity}, ${bytes('old_umk_pub', 32)}, ${bytes('new_umk_pub', 32)}, ${bytes('new_uek_pub', 32)},
  ${bytes('old_sig', 64)}, ${bytes('new_sig', 64)},
  PRIMARY KEY (user_id, server_name, old_sig, new_sig)
) STRICT;
CREATE TABLE trust_space_kinds (
  space_id TEXT PRIMARY KEY NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('personal', 'ledger', 'chat'))
) STRICT;
CREATE TABLE trust_server_pins (
  server_name TEXT PRIMARY KEY NOT NULL, ${bytes('server_key', 32)}, discovery TEXT NOT NULL
) STRICT;
CREATE TABLE trust_obligations (
  id TEXT PRIMARY KEY NOT NULL, ${space}, trigger TEXT NOT NULL, action TEXT NOT NULL,
  subject_user_id TEXT, subject_server_name TEXT, chat_space_id TEXT, ${integer('observed_epoch')},
  ${integer('attempts')}, batch_id TEXT, ${flag('done')}, ${flag('dismissed')},
  CHECK ((subject_user_id IS NULL) = (subject_server_name IS NULL))
) STRICT;
`;

const spaceIdSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

export function clearResyncCursor(
  db: { prepare(sql: string): { run(spaceId: string): unknown } },
  spaceId: string,
): void {
  const id = spaceIdSchema.parse(spaceId);
  db.prepare(
    'UPDATE sync_cursor SET cursor = 0, synced_at = NULL, revision = revision + 1 WHERE space_id = ?',
  ).run(id);
}
