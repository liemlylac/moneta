---
id: P3-53
title: Media port: reservation, quota and lookup by object id (memory + conformance)
phase: 3
status: in-progress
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

- [ ] Parallel reservations never exceed any limit; a refused one reserves nothing
- [ ] A purge racing a completion: exactly one wins, and the quota matches the winner
- [ ] A repeated delete or purge frees the quota once
- [ ] Refused calls change nothing; copies in and out; every race runs in both call orders
- [ ] The conformance suite uses public ports only and fails for mutations of the adapter
- [ ] Every export has a unit test, failure paths included
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-53-ports-media-reservation.md` passes

## Out of scope

- Endpoints, S3 and local drivers, presigning, Postgres

## Open questions

_None._

## Log

### 2026-12-24 — Claude Opus 5.6 — Planner

From P3-34 Q6.
