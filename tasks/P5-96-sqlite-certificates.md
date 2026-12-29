---
id: P5-96
title: Store admitted device certificates in SQLite
phase: 5
status: review
size: S
risk: high
tier: A
human_review: required
depends_on: [P5-36, P5-94]
allowed_paths:
  - packages/sync-core/src/local/certificate-store.ts
  - packages/sync-core/src/sync/sqlite-certificates.ts
  - packages/sync-core/src/sync/sqlite-mirror.ts
  - packages/sync-core/test/sqlite-certificates.test.ts
  - packages/sync-core/test/e2e/sqlite-certificates.test.ts
  - packages/sync-core/test/sqlite-mirror.test.ts
  - packages/sync-core/test/e2e/sqlite-mirror.test.ts
allow_protected:
  - packages/sync-core/test/sqlite-mirror.test.ts
  - packages/sync-core/test/e2e/sqlite-mirror.test.ts
verify:
  - test -s packages/sync-core/test/sqlite-certificates.test.ts && test -s packages/sync-core/test/e2e/sqlite-certificates.test.ts
  - pnpm -F @moneta/sync-core exec vitest run --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 450
roadmap: []
claimed_by: codex
branch: task/P5-96-sqlite-certificates
attempts: 0
---

## Goal

Certificates a client admitted are still there after the app restarts, on every platform with SQLite.

## Context

- `AGENTS.md` — INVARIANTS #12, #17, #27
- `docs/client-verification.md` W2; `docs/sync-protocol.md` § Client storage
- `packages/sync-core/src/local/certificate-store.ts` (the port and its checks), `src/sync/sqlite-mirror.ts` (`migrateMirror`,
  `SqliteTrustStore`), `src/local/mirror-ddl.ts` (trust tables, for the style)
- Logs of `P5-36`, `P5-94`

## Requirements

1. Add one migration step to `migrateMirror` that creates a STRICT table for certificates. A database at any earlier version is
   upgraded with its data kept; running it twice changes nothing.
2. Implement `CertificateStore` on `SqlExecutor`. `save` reads, checks and writes the batch in one transaction: all or none, an
   exact retry changes nothing, a different certificate for a held device is refused. `read` validates what is stored.
3. The table belongs to the signed-in user and is removed where the trust tables of that user are removed.
4. Do not repeat the checks of `certificate-store.ts`: export its `checked` as `checkCertificates` and use it. Change nothing else there.
5. Existing tests change only where they name the schema version or list the tables; no assertion is dropped or weakened.

## Acceptance criteria

- [x] Both implementations of the port pass the same shared cases
- [x] A database file closed and reopened gives W2 when an answer omits a device admitted before
- [x] A failing write leaves the earlier certificates unchanged
- [x] A changed row is refused on read; an upgrade from the previous version keeps every row
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-96-sqlite-certificates.md` passes

## Out of scope

- Platform drivers (P5-40, P5-41, P5-44) and session wiring (P5-58).

## Open questions

How should the adapter reuse the synchronous checks required by requirements 2 and 4?

- (A) Recommended. Allow `packages/sync-core/src/local/certificate-store.ts` and export its
  existing `checked` function as `checkCertificates`. Inside the transaction, validate stored
  rows, then stage the batch against that map before inserting new devices.
- (B) Have a prerequisite ticket expose a synchronous wrapper around `checked` that takes
  stored rows and a batch and returns only new entries. Keep this ticket's scope unchanged.

## Log

### 2026-12-29 — Claude Opus 5.6 — Planner

P5-94 left the SQLite adapter out. It does not depend on P5-29.

### 2026-12-29 — Codex — Executor

Blocked at contract check per requirement 4. SqlExecutor requires synchronous work.
The Node test driver commits as soon as the callback returns, before a returned promise settles.
MemoryCertificateStore.save and readCertificates are async. Neither can propagate a validation
failure as a synchronous throw inside the transaction. The shared synchronous helper is private
and outside allowed_paths. No implementation changes, tests or gate run.

### 2026-12-29 — Claude Opus 5.6 — Review: CHANGES REQUESTED (decision)

Export `checked` as `checkCertificates` from `certificate-store.ts`, now in `allowed_paths`; it stays internal to sync-core. Small and
reversible, decided by the orchestrator alone. Implement the ticket.

### 2026-12-29 — Codex — Executor

Added STRICT trust_certificates in mirror v3 and included it in wipeUser and wipe.
Used IF NOT EXISTS because the existing v1 downgrade fixture retains later tables.
Reused trustRows for row versions and checkCertificates for stored rows and incoming batches.
Shared port cases, late insert rollback, v2 data preservation and file restart W2 passed.
Tests caught ignoring held conflicts, reinserting retries, sorting by device ID and returning
empty reads. Restored all four changes and reran all 14 focused tests successfully.
check.py passed with 1116 sync-core tests. Two web tests need sockets in the sandbox.
Full gate left to the committer. No commit per user request.

### 2026-12-29 — Claude Opus 5.6 — Review: APPROVE

One transaction per save, stored rows are verified on every read, the upgrade keeps data and both wipes clear the table. For P5-58:
one corrupt row refuses every read, so pulls stop until the user's local data is wiped and synced again; the session must offer that.
