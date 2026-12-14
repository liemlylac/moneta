---
id: P1b-15
title: Pickled key store format (web/desktop at rest)
phase: 1b
status: todo
size: S
risk: high
tier: A
human_review: required
depends_on: [P1b-03]
allowed_paths:
  - packages/crypto/src/v2/pickle.ts
  - packages/crypto/test/v2/pickle.test.ts
allow_protected: []
verify:
  - test -f packages/crypto/test/v2/pickle.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/pickle.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 300
roadmap:
  - Pickled key store format (web/desktop at rest, D13)
claimed_by:
branch:
attempts: 0
---

## Goal

Keys at rest on web and desktop as one AEAD-sealed pickle (D13, INVARIANT #17).

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/crypto-spec.md` § Primitives (length-prefix rule, HKDF labels)
- `docs/crypto-spec.md` § Keys at rest on the client

## Requirements

1. `pickle(pickleKey, keys, userId, deviceId)` / `unpickle(...)` per the spec.

## Acceptance criteria

- [ ] Round-trip works; a pickle from another device id fails
- [ ] `scripts/ai/gate.sh tasks/P1b-15-pickle.md` passes

## Out of scope

- Changing `docs/` — a spec gap is a question for P1b-01 or a new spec ticket, never a guess
- Exporting v2 from `packages/crypto/src/index.ts` (P1b-21 does that)
- Touching v1 code under `packages/crypto/src/*.ts` or `vectors.json`

## Open questions

_None._

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).
