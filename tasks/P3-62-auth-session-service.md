---
id: P3-62
title: Issue, authorize, rotate and terminate sessions
phase: 3
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-59, P3-60, P3-61]
allowed_paths:
  - apps/api/src/auth/session-service.ts
  - apps/api/test/auth/session-service.test.ts
allow_protected: []
verify:
  - test -s apps/api/test/auth/session-service.test.ts
  - pnpm -F @moneta/api exec vitest run test/auth/session-service.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
max_diff_lines: 500
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Issue, authorize, rotate and terminate sessions. This is part of ROADMAP Phase 3c.

## Context

- `AGENTS.md` — INVARIANTS
- `ROADMAP.md` — Phase 3c
- `docs/identity-and-auth.md` § Sessions without a device certificate, DPoP
- `docs/client-api.md` § Conventions, Auth
- `apps/api/src/storage/ports/devices.ts`
- `tasks/QUESTIONS.md` — P3-33 unknown refresh token counts as reuse; deleted accounts disabled

## Requirements

1. Create a family only after authenticated account input, using active certified device when the proof key matches, otherwise provisional for one hour. Refuse withdrawn keys. Use authoritative storage state for each access, including immediate revocation, promotion and expiry.
2. On refresh verify proof binding, atomically rotate via the existing port and revoke on reuse only after the correct key is established; logout revokes current family. Return the protocol Session DTO with actual scope and expiry.
3. Expose an authorization helper with explicit certified default and permitted provisional scope based on endpoint identity. Keep proof-only endpoints separate. The provisional allowlist must use exact registry IDs from the identity spec: refresh, logout, devices.register, keys.firstUpload, keys.getBackup, keys.ownPublic, own inbox operations, escrow check start/finish, and devices.deactivate after a valid refusal. Resource- and refusal-specific checks remain with the relevant handler. Unknown endpoint IDs are denied. Avoid trusting scope or device data in the token over the family read.

## Acceptance criteria

- [ ] Unit tests cover every state transition, expiry, wrong key, revoked family, deleted user, logout, and promotion.
- [ ] Service integration uses real signed tokens and storage: issue, authorize, refresh, logout, and session refusal after deactivation, with concurrent refresh covered.
- [ ] Unit tests cover every new export and its failure paths.
- [ ] Existing tests and immutable vectors are unchanged.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-62-auth-session-service.md` passes.

## Out of scope

Controllers, key directory and socket handling. SSO (3c′), escrow endpoints (3c″), and subsequent ROADMAP phases.

## Open questions

_None._

## Log

### 2026-12-31 — Codex — Planner

Created from the v2 design, protocol registry and current Phase 3a/3b implementation.
