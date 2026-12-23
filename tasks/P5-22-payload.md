---
id: P5-22
title: Classify encrypted content and validate inner payloads
phase: 5
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-01, P5-08, P2b-08, P2b-08b]
allowed_paths:
  - packages/sync-core/src/sync/payload.ts
  - packages/sync-core/test/payload.test.ts
  - packages/sync-core/test/e2e/payload.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/payload.test.ts && test -s packages/sync-core/test/e2e/payload.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/payload.test.ts test/e2e/payload.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 640
roadmap: []
claimed_by: claude
branch: task/P5-22-payload
attempts: 0
---

## Goal

Classify encrypted content and validate inner payloads.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/client-verification.md` § Record pipeline
- `docs/crypto-spec.md` § Records and Record kinds
- `docs/crypto-spec.md` § Record format
- `docs/spaces.md` § Wallet payloads and History visibility
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-01`, `P5-08`, `P2b-08` before starting.

## Requirements

1. Implement readPayload for authenticated candidates with verified epoch authorization and keyring verdict supplied.
2. Use verifyRecord with actual rights and the prescribed keys, RecordInner, migrate and strict kind schemas.
3. Enforce space kind, key class, null-on-delete and nested personal signatures.
4. Recognize K_pub only for epoch.
5. Handle superseded before hidden, skipped, pending_key, newer_format and typed invalid reasons.
6. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
7. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
8. Enforce the whole table of `crypto-spec.md` § Record kinds, `linked_chat` included: a kind outside its space kinds or under a key class the table does not give is `invalid` (`bad_payload`, W3). The space kind is the value pinned in the `TrustStore`, passed in by the caller.
9. Take the P5-10 context with its required revocation index.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Signed examples exercise each classification, EK then HK, missing key versus bad ciphertext, wrong kind, malformed deletion, invalid inner signature and future format without decryption.
- [x] No unvalidated payload returns as verified.
- [x] A table test lists literally every kind x (EK, HK, K_pub) x (ledger, chat, personal) combination with its expected outcome and signs a real record for each; only the combinations of the spec table verify. It fails if a kind is missing from the table.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-22-payload.md` passes under the loopback exception below.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Decisions

**Key class of a deletion whose kind is unknown → A.** The kind / key-class table applies to live payloads
and to deletions whose target kind is already verified. When the kind is unknown, an authorized, ordered
`deleted: true, payload: null` is a kindless deletion under `EK` or `HK` in ledger and chat spaces, or
`EK` in a personal space; never under `K_pub`. It may suppress a record by id. It never changes keyring
state or a trusted chat link. A keyring withdrawal still needs its own replay verdict.

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.

### 2026-12-22 — Claude — Planner (review round 1)

Finding 6. Owns EC-156 (space-kind and key-class check) and takes `linked_chat` from P2b-08b.

### 2026-12-23 — Executor

Blocked before implementation. Read `ROADMAP.md` Phase 5, `client-verification.md` § Record
pipeline, `crypto-spec.md` §§ Records, Record kinds, Integrity rules 2–3, Record format and Keyring
and epochs, `spaces.md` §§ The wallet's chat, Wallet payloads and History visibility, and
`sync-protocol.md` § Deletion. Checked the crypto and sync-core entry points, `verifyRecord`,
`RecordInner`, the TrustStore space kind, and the contracts and Logs of P5-01, P5-08, P5-10,
P2b-08 and P2b-08b. `RecordInner` enforces the null tombstone form, and neither the row header
nor the predecessor stub can supply the deleted kind. Option A allows deletion on fresh sync
without authenticating the target kind; option B keeps the key-class check strict but can leave a
deletion deferred indefinitely when only a stub is available. The P5-21/P1b-37 decision covers
rejecting a deletion carrying content. Gate attempts remain at zero pending the reader rule.

### 2026-12-23 — Claude — Planner (autonomous decision)

Open question answered: A, small. B leaves a deletion deferred for ever when its predecessor is only a
stub, which every fresh sync after a purge meets. A shows nothing a verified author did not delete and
cannot touch keys or the chat link. Revisit if: a deletion ever carries its kind.

### 2026-12-23 — Executor

Read ROADMAP § Phase 5, client-verification § Record pipeline, crypto-spec §§ Records, Record kinds,
Record format, Keyring and epochs and Signed objects, and spaces §§ Wallet payloads and History
visibility. Applied decision A. All checks passed except `apps/web/test/web-shell.test.ts` →
“serves from a loopback origin with no proxy” (`listen EPERM` on `127.0.0.1`).

### 2026-12-23 — Claude — Reviewer (round 1, ce62f32)

CHANGES REQUESTED: nested signatures are checked only against the current UMK; a `umk_rotation` is not bound to
the user's UMK; ten guards have no killing test. Decided (small): `ReadOptions` gains `trustedUmks` and
`firstReadableEpoch`, so records from before a from-join admission are `hidden`, not `pending_key`.

### 2026-12-23 — Executor (fix round 1)

Findings applied. `ReadOptions` now takes `trustedUmks` (required) and `firstReadableEpoch`. Nested
`cross_sign` and `device_revocation` signatures verify against any trusted UMK; a `umk_rotation` also
needs its old or new UMK in that list. A deletion of a known keyring kind is `verified` only with the
`applied` / `withdrawal` verdict (`skipped` / `W22` stays `skipped`). Reading: both need `EK`, as the
record table and the W22 guard do, although replay also opens a withdrawal with `HK`.

The merge of `develop` (P1b-37) had left tests failing: the crypto validator now refuses a null
payload without `deleted`, and the reverse. The future-format test uses a live record, and the two
malformed-deletion cases now assert that the writer refuses them, as `verifyRecord` shares the check.

Each guard named in the review was removed in turn and a test failed. The gate passes against
`develop`, the loopback test included.

### 2026-12-23 — Claude Sonnet 5.6 — Reviewer (round 2, 99e0895)

APPROVE. All round 1 findings are closed; verify commands and the full gate pass; 37 of 39 mutants are
killed. Nits: no test for a `skipped` verdict on a row no held key opens, nor for the `applied` half of the
withdrawal check. Edge cases EC-251 to EC-253.
