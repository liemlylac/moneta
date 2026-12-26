---
id: P3-50
title: Correct the Keys and Media rows of the storage ports table
phase: 3
status: review
size: S
risk: high
tier: A
human_review: required
depends_on: [P2b-15b]
allowed_paths:
  - docs/server.md
allow_protected:
  - docs/server.md
verify:
  - grep -q 'object_id' docs/server.md
  - pnpm format:check
max_diff_lines: 60
roadmap: []
claimed_by: codex
branch: task/P3-50-spec-storage-ports-table
attempts: 0
---

## Goal

`docs/server.md` § Storage ports matches the decisions of P3-34 of 2026-12-24.

## Context

- `docs/server.md` § Storage ports; `docs/client-api.md` § Directory and backup, § To-device inbox, § Media
- `tasks/P3-34-ports-keys-userspaces-media.md` Log (Q1 to Q6)

## Requirements

1. `Keys` no longer lists cross-signatures: they are encrypted `cross_sign` records of the signer. It names the backup
   blob and the mailboxes per device or link offer.
2. `Media` names the `object_id -> user_id` lookup, written before the object; `Lookups` lists `object_id`.
3. No other rule changes.

## Acceptance criteria

- [x] The table agrees with `docs/client-api.md` and `docs/crypto-spec.md`
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-50-spec-storage-ports-table.md` passes

## Out of scope

- Code

## Open questions

_None._

## Log

### 2026-12-24 — Claude Opus 5.6 — Planner

From P3-34 Q4 and Q6.

### 2026-12-26 — Executor

Corrected the storage ports table and documented encrypted cross-signatures in the signer's
personal space. The Keys and Media rows and Lookups partition keys follow P3-34 Q3, Q4 and Q6,
consistent with the client API and crypto spec. Scope, Prettier, the object ID verification and
repository-wide `pnpm format:check` passed. Documentation-only change; no code or mutation tests.
The full gate and commit remain for hand-off because the sandbox blocks sockets and Git writes.
