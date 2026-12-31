---
id: P3-65
title: Implement email OPAQUE registration exchange
phase: 3
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-56, P3-57, P3-62, P3-63, P3-64]
allowed_paths:
  - apps/api/src/auth/register-service.ts
  - apps/api/test/auth/register-service.test.ts
allow_protected: []
verify:
  - test -s apps/api/test/auth/register-service.test.ts
  - pnpm -F @moneta/api exec vitest run test/auth/register-service.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
max_diff_lines: 450
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Implement email OPAQUE registration exchange. This is part of ROADMAP Phase 3c.

## Context

- `AGENTS.md` — INVARIANTS
- `ROADMAP.md` — Phase 3c
- `docs/identity-and-auth.md` § Email + password (OPAQUE), Sessions without a device certificate
- `docs/client-api.md` § Auth
- `packages/protocol/src/auth.ts`

## Requirements

1. Implement registerStart/registerFinish service using shared DTOs, real crypto OPAQUE, policy and purpose/key-bound exchange state. Allocate a server random user ID before OPAQUE registration response, retaining it in flow state; never disclose it until successful finish.
2. Complete the resolved P3-63 registration workflow before issuing a provisional session. Duplicate canonical email is conflict in the supported configuration. Do not activate partial state; consume exchange state and preserve consistency under failures.

## Acceptance criteria

- [ ] Unit tests cover policy failures, invalid/expired/used flow, wrong proof binding, duplicate, and storage failure with no session.
- [ ] Integration uses real client and server OPAQUE registration, memory storage and session service; verifies the persisted record and provisional session.
- [ ] Unit tests cover every new export and its failure paths.
- [ ] Existing tests and immutable vectors are unchanged.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-65-opaque-register.md` passes.

## Out of scope

HTTP route wiring and login. SSO (3c′), escrow endpoints (3c″), and subsequent ROADMAP phases.

## Open questions

_None._

## Log

### 2026-12-31 — Codex — Planner

Created from the v2 design, protocol registry and current Phase 3a/3b implementation.
