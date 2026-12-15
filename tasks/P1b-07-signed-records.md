---
id: P1b-07
title: Signed, versioned records and the verification chain
phase: 1b
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P1b-05]
allowed_paths:
  - packages/crypto/src/v2/records.ts
  - packages/crypto/test/v2/records.test.ts
  - packages/crypto/test/v2/e2e/signed-records.test.ts
allow_protected: []
verify:
  - test -f packages/crypto/test/v2/records.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/records.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/e2e/signed-records.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 700
roadmap:
  - Signed, versioned records (D4) + verification chain record → device cert → UMK
claimed_by: claude
branch: task/P1b-07-signed-records
attempts: 1
---

## Goal

Encrypt, sign and verify records (D4): the format every space record uses.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/crypto-spec.md` § Primitives (length-prefix rule, HKDF labels)
- `docs/crypto-spec.md` § Records, § Envelope, and the withholding decision from P1b-01
- `packages/crypto/src/records.ts` (v1, for padding)

## Requirements

1. `encryptRecord` builds `inner`, the AAD, pads to 256, encrypts, signs with `DeviceKeyStore`.
2. `verifyRecord` checks in order: signature → device cert → author UMK (pinned/verified,
   passed in) → write rights at that epoch (passed in) → AEAD. Each failure is a typed error.
3. A rollback guard helper: given the highest held version, reject a lower one.

## Acceptance criteria

- [x] Each step of the chain has a test where only that step fails, with its own error
- [x] Swapping ciphertexts between two records fails (AAD)
- [x] A lower version than the held one is rejected
- [x] `scripts/ai/gate.sh tasks/P1b-07-signed-records.md` passes

## Out of scope

- Changing `docs/` — a spec gap is a question for P1b-01 or a new spec ticket, never a guess
- Exporting v2 from `packages/crypto/src/index.ts` (P1b-21 does that)
- Touching v1 code under `packages/crypto/src/*.ts` or `vectors.json`

## Open questions

_None._

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).

### 2026-12-15 — Claude Opus 5.5 — Executor

Built `packages/crypto/src/v2/records.ts` on the existing v2 modules (encoding, aead, kdf label,
device-keystore, identity):

- `recordAad` (lp of `space_id, record_id, epoch, schema_version, author_device_id, version,
dev_seq`, uuids as text, numbers as `uint`), `recordSigningInput`
  (`lp("moneta:record:v2", AAD, nonce, SHA-256(ct))`).
- `encryptRecord(header, inner, key, store)`: validates header and `inner`, `pad(JSON(inner), 256)`,
  XChaCha20-Poly1305 under the AAD, ES256 signature from the `DeviceKeyStore`.
- `verifyRecord(record, ctx)`: shape → signature → device cert → author UMK trust → write rights
  at the epoch (`canWrite` callback) → trial AEAD over `ctx.keys` → inner shape. Each failure throws
  `RecordError` with its own `code`; returns `{ inner, keyIndex }`.
- `checkRollback(held, incoming)`: rejects a lower version.
- Tests: `test/v2/records.test.ts` (unit, 13) and `test/v2/e2e/signed-records.test.ts` (5: full
  chain, forged author, swapped ciphertext incl. a member re-signing another record's ciphertext,
  server-changed AAD fields, rollback). The coordinator added the e2e path to `allowed_paths` and
  `verify`.

For review:

- `max_diff_lines` raised 500 → 700: the coordinator-required e2e file (~170 lines) does not fit
  the original budget.
- JSON shape of `inner`: `{ payload, deleted, seen: { <device_id>: dev_seq ≥ 1 }, keyringHead:
{ recordId, version } | null }`, keys exactly these (unknown keys rejected on read, dropped on
  write). The spec names `keyringHead` as "record id + version" but not its JSON keys, nor a value
  before any keyring record exists; `{ recordId, version }` and `null` are my choice — please
  confirm (it is inside the ciphertext, so it changes plaintext bytes).
- `payload` is any JSON value (integers must be safe, no NaN/Infinity); its per-kind Zod schema is
  for `packages/schema`. `packages/crypto` has no Zod dependency, so `inner` is checked by hand.
- `schema_version` bounded to 0..32767 (the Postgres `smallint` column); `epoch` ≥ 0,
  `dev_seq` ≥ 1, `version` 1..2³¹−1.
- The author's UMK trust is passed in as `trust: 'verified' | 'pinned' | 'untrusted'`; the cert
  must match `author_device_id` and the author's `user_id`/`server_name`, else `bad_device_cert`.
- Order follows crypto-spec § Records (signature before cert), not client-verification § Record
  pipeline (author before signature); the result is the same set of rejections.
- `verifyRecord` reports any AEAD failure over all given keys as `bad_ciphertext`; the
  `hidden` / `pending_key` states and the `K_pub`-only-for-`epoch` rule belong to the pipeline
  caller. Equal versions pass `checkRollback` (re-delivery); revocation cutoffs, version chain,
  `dev_seq` accounting and equivocation are P1b-11 / pipeline work.
- 2026-12-15: Reviewed and merged into `develop` by the coordinator.
