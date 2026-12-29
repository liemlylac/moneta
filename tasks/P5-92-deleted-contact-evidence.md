---
id: P5-92
title: Let a deleted contact record stop counting as evidence
phase: 5
status: in-progress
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

- [ ] Delete, add again with a new key and verify: no W1b, and the recipient is returned
- [ ] A withheld deletion, an older deletion and a deletion of another record each keep W1b
- [ ] The result is the same in both arrival orders and after a restart
- [ ] A deletion whose author is revoked does not count
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-92-deleted-contact-evidence.md` passes

## Out of scope

- The contact and SAS flows (P5-55), existing tests, specs and frozen vectors

## Open questions

_None._

## Log

### 2026-12-29 — Claude Opus 5.6 — Planner

Split from P5-55, whose executor found that EC-304 needs a change outside its paths.
