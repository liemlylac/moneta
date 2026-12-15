---
id: P1b-14
title: Recovery-key escrow: PIN + pepper wrapping
phase: 1b
status: in-progress
size: S
risk: high
tier: A
human_review: required
depends_on: [P1b-03, P1b-13]
allowed_paths:
  - packages/crypto/src/v2/escrow.ts
  - packages/crypto/test/v2/escrow.test.ts
allow_protected: []
verify:
  - test -f packages/crypto/test/v2/escrow.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/escrow.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 300
roadmap:
  - Escrow: PIN/passphrase + server `pepper` wrapping of the recovery key, PIN OPAQUE check (D1)
claimed_by: claude-opus-5-5
branch: task/P1b-14-escrow
attempts: 0
---

## Goal

Wrap the recovery key for E2EE platform stores with PIN + server `pepper` (D1, INVARIANT #16).

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/crypto-spec.md` § Primitives (length-prefix rule, HKDF labels)
- `docs/crypto-spec.md` § Recovery-key escrow

## Requirements

1. `escrow_key` and `escrow_blob` exactly as specified, Argon2id parameters per P1b-01.
2. PIN change rotates `pepper` and rewrites the blob.

## Acceptance criteria

- [ ] Wrong PIN or wrong pepper fails
- [ ] The blob alone, or the pepper alone, cannot be opened in a test harness
- [ ] `scripts/ai/gate.sh tasks/P1b-14-escrow.md` passes

## Out of scope

- Changing `docs/` — a spec gap is a question for P1b-01 or a new spec ticket, never a guess
- Exporting v2 from `packages/crypto/src/index.ts` (P1b-21 does that)
- Touching v1 code under `packages/crypto/src/*.ts` or `vectors.json`

## Open questions

_None._

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).
