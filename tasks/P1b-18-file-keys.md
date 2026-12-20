---
id: P1b-18
title: File keys wrapped per epoch
phase: 1b
status: in-progress
size: S
risk: high
tier: A
human_review: required
depends_on: [P1b-08]
allowed_paths:
  - packages/crypto/src/v2/files.ts
  - packages/crypto/test/v2/files.test.ts
allow_protected: []
verify:
  - test -f packages/crypto/test/v2/files.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/files.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 300
roadmap:
  - File keys wrapped per epoch
claimed_by: claude-opus-5-5
branch: task/P1b-18-file-keys
attempts: 0
---

## Goal

Attachments encrypted once; their keys wrapped under the referencing record's epoch key.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/crypto-spec.md` § Primitives (length-prefix rule, HKDF labels)
- `docs/crypto-spec.md` § Files
- `packages/crypto/src/files.ts` (v1)

## Requirements

1. Encrypt/decrypt file bytes; wrap/unwrap `fileKey` with the spec AAD.

## Acceptance criteria

- [ ] Unwrapping under another record id or epoch fails
- [ ] `scripts/ai/gate.sh tasks/P1b-18-file-keys.md` passes

## Out of scope

- Changing `docs/` — a spec gap is a question for P1b-01 or a new spec ticket, never a guess
- Exporting v2 from `packages/crypto/src/index.ts` (P1b-21 does that)
- Touching v1 code under `packages/crypto/src/*.ts` or `vectors.json`

## Open questions

_None._

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).
