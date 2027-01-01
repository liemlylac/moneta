---
id: P3-59
title: Persist authoritative session family lifetimes and state
phase: 3
status: in-progress
size: L
risk: high
tier: A
human_review: required
depends_on: [P3-33b, P3-37b, P3-45]
allowed_paths:
  - apps/api/src/storage/ports/devices.ts
  - apps/api/src/storage/memory/users.ts
  - apps/api/src/storage/memory/devices.ts
  - apps/api/src/storage/postgres/devices.ts
  - apps/api/src/storage/postgres/users.ts
  - apps/api/test/storage/conformance/session-family.ts
  - apps/api/src/storage/postgres/schema/user.ts
  - apps/api/drizzle/0001_session_lifetimes.sql
  - apps/api/drizzle/meta/0001_snapshot.json
  - apps/api/drizzle/meta/_journal.json
  - apps/api/test/storage/postgres/migrate.test.ts
  - apps/api/test/storage/session-family.test.ts
  - apps/api/test/storage/postgres/session-family.test.ts
allow_protected:
  - apps/api/test/storage/postgres/migrate.test.ts
verify:
  - test -s apps/api/test/storage/session-family.test.ts
  - test -s apps/api/test/storage/postgres/session-family.test.ts
  - pnpm -F @moneta/api exec vitest run test/storage/session-family.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api exec vitest run --config vitest.pg.config.ts test/storage/postgres/session-family.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api exec vitest run --config vitest.pg.config.ts test/storage/postgres/migrate.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
max_diff_lines: 800
roadmap: []
claimed_by: codex
branch: task/P3-59-session-family-state
attempts: 0
---

## Goal

Persist authoritative session family lifetimes and state. This is part of ROADMAP Phase 3c.

## Context

- `AGENTS.md` — INVARIANTS
- `ROADMAP.md` — Phase 3c
- `docs/configuration.md` § sessions
- `docs/identity-and-auth.md` § Sessions without a device certificate, DPoP
- `tasks/P3-33b-ports-sessions-device-cap.md`, `tasks/P3-37b-postgres-adapter-accounts-b.md`
- `apps/api/src/storage/ports/devices.ts`, memory and postgres devices adapters

## Requirements

1. Add a user-partition-scoped authoritative family read that reports live binding, current device status and certification, and timestamps without returning the token hash. Preserve provisional absolute expiry, certified absolute session deadline, and idle refresh deadline independently; promotion removes only the provisional deadline.
2. Persist issuance and last successful refresh/activity as needed for configured idle and absolute limits; enforce them under the existing partition lock at family creation, rotation and promotion. Add a forward migration. The existing migration test hardcodes one applied migration; update only that count to two, preserving all assertions. Preserve compatibility of prior port callers and migration data; fail closed for unusable legacy families. Reuse existing revoked/deactivated/deleted checks. Permit a credential-version predicate on family creation under the user lock for login so a stale authenticated exchange cannot create a family after credential replacement. Preserve existing createFamily callers.

## Acceptance criteria

- [ ] Shared unit/adapter contract covers both adapters, exact expiry boundaries, promotion without extending absolute deadline, revoked/deactivated/deleted state, wrong user and concurrent rotate.
- [ ] Integration tests create, read, promote and rotate real storage families and reopen Postgres to verify persisted lifetime.
- [ ] Unit tests cover every new export and its failure paths.
- [ ] Existing tests are unchanged except the two migration-count assertions explicitly authorized above; immutable vectors are unchanged.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-59-session-family-state.md` passes.

## Out of scope

JWT and HTTP guards. SSO (3c′), escrow endpoints (3c″), and subsequent ROADMAP phases.

## Open questions

_None._

## Log

### 2026-12-31 — Codex — Planner

Created from the v2 design, protocol registry and current Phase 3a/3b implementation.
