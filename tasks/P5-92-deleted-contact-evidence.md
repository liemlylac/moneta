---
id: P5-92
title: Let a deleted contact record stop counting as evidence
phase: 5
status: review
size: S
risk: high
tier: A
human_review: required
depends_on: [P5-19, P5-83]
allowed_paths:
  - packages/sync-core/src/sync/directory.ts
  - packages/sync-core/test/deleted-contacts.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/deleted-contacts.test.ts
  - pnpm -F @moneta/sync-core exec vitest run --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 260
roadmap: []
claimed_by: codex
branch: task/P5-92-deleted-contact-evidence
attempts: 0
---

## Goal

A person who was deleted and added again with a new key can be verified again (EC-304).

## Context

- `AGENTS.md` — INVARIANTS #10, #13, #27
- `docs/client-verification.md` § Warning catalogue, W1b and W5
- `packages/sync-core/src/sync/directory.ts`: `ingestPersonal`, `readEvidence`, `judgeKeys`
- `packages/sync-core/src/local/trust-store.ts`: `addEvidence`, `signed`
- The Log of P5-19

## Requirements

1. `ingestPersonal` stores a verified deletion of a record whose held evidence is a `contact`. It stores no other deletion.
2. `readEvidence` orders the deletion with the other copies of that record by the normal conflict rule. A winning deletion names no
   key; a deletion that loses changes nothing.
3. A deletion never removes stored evidence, a pin, a `cross_sign`, a revocation or a rotation.
4. Without the deletion, for example because the server withholds it, the result stays as strict as today.

## Acceptance criteria

- [x] Delete, add again with a new key and verify: no W1b, and the recipient is returned
- [x] A withheld deletion, an older deletion and a deletion of another record each keep W1b
- [x] The result is the same in both arrival orders and after a restart
- [x] A deletion whose author is revoked does not count
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-92-deleted-contact-evidence.md` passes

## Out of scope

- The contact and SAS flows (P5-55), existing tests, specs and frozen vectors

## Open questions

_None._

## Log

### 2026-12-29 — Claude Opus 5.6 — Planner

Split from P5-55, whose executor found that EC-304 needs a change outside its paths.

### 2026-12-29 — Codex — Executor

Stored verified null payloads only for held contacts. Ordered them with compareCopies before matching
the user. Tied live copies still count. Reopening excludes revoked authors and leaves pins intact.
P5-28 must pass openEvidence as the fourth ingestPersonal argument for contacts from earlier batches.
Encrypted envelopes alone cannot distinguish contacts from cross-signatures. Without the opener only
contacts admitted in the same batch qualify. A deletion arriving alone before any contact is ignored
per requirement 1. Both orders within a batch work.
Tests caught accepting ties as wins, ignoring null winners, storing unrelated deletions and skipping
earlier batches. Restored all four mutations. check.py passed including 990 sync-core tests.
Two web tests need sockets. Full gate left to the committer.

### 2026-12-29 — Claude Opus 5.6 — Review: APPROVE

A deletion counts only when it wins by the normal conflict rule and its author still verifies; every missing input keeps W1b.
Duty for P5-28: pass `openEvidence` to `ingestPersonal`, else a deletion in a later batch is ignored and W1b stays.
