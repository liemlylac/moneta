---
id: P1b-17
title: Short authentication string for user-to-user verification
phase: 1b
status: todo
size: S
risk: high
tier: A
human_review: required
depends_on: [P1b-03, P1b-05]
allowed_paths:
  - packages/crypto/src/v2/sas.ts
  - packages/crypto/test/v2/sas.test.ts
allow_protected: []
verify:
  - test -f packages/crypto/test/v2/sas.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/sas.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 300
roadmap:
  - Short authentication string (emoji/number) for user-to-user verification
claimed_by:
branch:
attempts: 0
---

## Goal

SAS (emoji or digits) and QR verification that mark another UMK verified.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/crypto-spec.md` § Primitives (length-prefix rule, HKDF labels)
- `docs/crypto-spec.md` § Short authentication string

## Requirements

1. Commit-then-reveal ephemeral exchange; SAS derivation and encodings per P1b-01.

## Acceptance criteria

- [ ] Both sides derive the same SAS; a substituted ephemeral key changes it
- [ ] Revealing a key that does not match the commitment fails
- [ ] `scripts/ai/gate.sh tasks/P1b-17-sas.md` passes

## Out of scope

- Changing `docs/` — a spec gap is a question for P1b-01 or a new spec ticket, never a guess
- Exporting v2 from `packages/crypto/src/index.ts` (P1b-21 does that)
- Touching v1 code under `packages/crypto/src/*.ts` or `vectors.json`

## Open questions

_None._

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).
