---
id: P3-53
title: Media port: reservation, quota and lookup by object id (memory + conformance)
phase: 3
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-34]
allowed_paths:
  - apps/api/src/storage/ports/media.ts
  - apps/api/src/storage/ports/lookups.ts
  - apps/api/src/storage/keys.ts
  - apps/api/src/storage/storage.ts
  - apps/api/src/storage/memory/media.ts
  - apps/api/src/storage/memory/lookups.ts
  - apps/api/src/storage/memory/index.ts
  - apps/api/test/storage/conformance/media.ts
  - apps/api/test/storage/memory-media.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/storage/memory-media.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 600
roadmap: []
claimed_by: claude-sonnet-5-6
branch: task/P3-53-ports-media-reservation
attempts: 0
---

## Goal

Uploads are reserved, completed, deleted and purged with exact per-user limits, and found by object id alone.

## Context

- `AGENTS.md` — INVARIANTS #1, #22
- `docs/client-api.md` § Media; `docs/configuration.md` § `media`; `docs/server.md` § Storage ports
- `tasks/P3-34-ports-keys-userspaces-media.md` Log (Q6)

## Requirements

1. The lookup `object_id -> user_id` (insert-if-absent, keyed by `object_id`) is written before the object. A lookup
   without an object answers as no object.
2. `reserve(userId, object, limits)` checks the storage, period and pending-upload limits and reserves in one write.
3. `complete`, `get`, `delete` (frees the quota once) and `purgeExpired(userId, olderThan)`; completion and purge
   exclude each other. An object is readable from completion until deletion.
4. Only object id, uploader, size and times are stored.

## Acceptance criteria

- [x] Parallel reservations never exceed any limit; a refused one reserves nothing
- [x] A purge racing a completion: exactly one wins, and the quota matches the winner
- [x] A repeated delete or purge frees the quota once
- [x] Refused calls change nothing; copies in and out; every race runs in both call orders
- [x] The conformance suite uses public ports only and fails for mutations of the adapter
- [x] Every export has a unit test, failure paths included
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-53-ports-media-reservation.md` passes

## Out of scope

- Endpoints, S3 and local drivers, presigning, Postgres

## Open questions

_None._

## Log

### 2026-12-24 — Claude Opus 5.6 — Planner

From P3-34 Q6.

### 2026-12-24 — Claude Sonnet 5.6 — Executor

Added the `Media` port, memory adapter and conformance suite, `ObjectId`, and the `object_id` lookup key.
`createLookups` needed no change. Each race path (reserve, complete, delete, purge) was made non-atomic by
hand; a test failed every time.

Readings the reviewer should check:

- A period limit is a sliding window over reservation times and counts removed objects too (deleted or
  purged); otherwise upload-then-delete would pass any "cap over time". `delete` frees only storage and
  the pending slot (`docs/client-api.md` names only the storage quota). Removed rows are therefore kept.
- Storage and pending limits count an expired upload until `purgeExpired` removes it.
- `complete` takes the same cut-off as the purge: `createdAt < olderThan` is expired. A repeat succeeds.
- `delete` of a missing or removed object is `not_found`. The `object_id` lookup is never deleted.
- The port is keyed by the uploader; `forbidden` for another user is the caller's check against the lookup.

For later tickets:

- `purgeExpired` answers the removed ids once. If the purge task stops before it deletes the bytes, they
  stay in object storage; that ticket has to decide how to retry.
- No port call lists users with pending uploads, so `media_purge` needs its own way to find them.
- A Postgres adapter needs one serialised write per user for `reserve`, and may drop removed rows only
  after the longest configured period.

### 2026-12-24 — Claude Opus 5.6 (orchestrator) — Reviewer: APPROVE (052a6bb)

Stand-in for Codex, same vendor, allowed by the human for now. Matches docs/client-api.md § Media: one atomic check for the three limits, completion and purge exclude each other, the quota is freed once, removed objects still count toward the period limits. Every reading of the Log is accepted. Follow-ups: EC-340, EC-341.
