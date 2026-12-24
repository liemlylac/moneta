---
id: P1b-44
title: Give every signed copy its own replay verdict, keyed by record_hash
phase: 1b
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P1b-40, P5-22]
allowed_paths:
  - packages/crypto/src/keyring-replay.ts
  - packages/crypto/src/keyring-joiner.ts
  - packages/crypto/src/write-rules.ts
  - packages/crypto/test/verdict-per-copy.test.ts
  - packages/sync-core/src/sync/replay.ts
  - packages/sync-core/src/sync/write-permission.ts
  - packages/sync-core/test/verdict-per-copy.test.ts
allow_protected: []
verify:
  - test -s packages/crypto/test/verdict-per-copy.test.ts && test -s packages/sync-core/test/verdict-per-copy.test.ts
  - pnpm -F @moneta/crypto exec vitest run --passWithNoTests=false
  - pnpm -F @moneta/sync-core exec vitest run --passWithNoTests=false
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json
max_diff_lines: 450
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P1b-44-verdict-per-copy
attempts: 1
---

## Goal

A copy signed by one author never takes the replay verdict of another copy with the same `record_id` and `version`.

## Context

- `AGENTS.md` — INVARIANTS #2, #8, #12, #27
- `docs/crypto-spec.md` § Concurrent transitions, § Replay; `docs/client-verification.md` § Record pipeline
- `packages/crypto/src/keyring-replay.ts` (`ReplayResult.records`), `keyring-joiner.ts`, `write-rules.ts`
- `packages/sync-core/src/sync/replay.ts` (`refusedBySchema`, `withW17`, `select`), `write-permission.ts`
- Review of P5-24 of 2026-12-24, findings 2 and 3 (in its Log)

## Requirements

1. `ReplayResult`, `JoinResult` and `SpaceReplay` gain `verdicts: Map<string, Verdict>`, keyed by the `record_hash` of the
   row (`keyringHeadOf(link).hash`), rows only. `records` stays as it is, for the existing callers and tests.
2. Every lookup inside the allowed files that asks about one held copy uses `verdicts`. Remaining uses of `records` name
   their reason in the Log.
3. Every place that builds, replaces or adds to `records` (joiner, `awaiting_history_keys`, refused by schema, format hold)
   does the same in `verdicts`, for the exact copies it means.
4. No verdict, warning, encoding or vector changes for a space without two copies of one `(record_id, version)`.

## Acceptance criteria

- [x] A certified non-member signs a readable `epoch` payload under the `record_id` and version of a member's transaction:
      the member's copy has no verdict of the other copy, in both arrival orders
- [x] Two copies of a keyring record, one applied and one refused, lost or held by a newer format, keep their own verdicts
- [x] The write rules and the schema check judge the held copy, not a rival's
- [x] Unit tests cover every changed export, failure paths included, and fail when a lookup goes back to `records`
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-44-verdict-per-copy.md` passes

## Out of scope

- `apply-records.ts` (P5-24); removing `records`

## Open questions

_None._

## Log

### 2026-12-24 — Claude Opus 5.6 — Planner

From the P5-24 review: verdicts shared by `(record_id, version)` let a non-member remove a verified record. Small decision,
additive: a second map by `record_hash`. Rejected: a filter in `apply-records.ts` only, because the write rules and
the schema check read the same shared verdict.

### 2026-12-24 — Claude Sonnet 5.6 — Executor

Added `verdicts`; write rules, joiner `W16`, schema check and `W17` read it (reverting one fails a test). Remaining
`records`: filled and passed on (callers, `ReplayResult` type), no lookup.
Readings: `W10` names no hash, so `W17` takes the v1 rows of its record and device; `W20` `badgeOnly` also picked a copy
by `record_id`, now asks every lost copy by a named device. Unchanged: `brokenPin`, `W19`/`W16` match by `record_id`.

### 2026-12-24 — Claude Opus 5.6 (orchestrator) — Reviewer: APPROVE (c874066)

Stand-in for Codex, same vendor, allowed by the human for now. Every place that fills or changes records does the same in verdicts for the exact copies it means; no lookup reads records any more. The stricter W20 cause check is accepted: a rival copy could turn a block into a badge. Vectors unchanged.
