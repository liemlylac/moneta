---
id: P3-63
title: Define recoverable registration across email and user partitions
phase: 3
status: blocked
size: L
risk: high
tier: A
human_review: required
depends_on: [P3-55, P3-59, P3-31, P3-37b]
allowed_paths:
  - apps/api/src/storage/ports/users.ts
  - apps/api/src/storage/ports/lookups.ts
  - apps/api/src/storage/ports/outbox.ts
  - apps/api/src/storage/memory/users.ts
  - apps/api/src/storage/memory/index.ts
  - apps/api/src/storage/postgres/users.ts
  - apps/api/src/storage/postgres/lookups.ts
  - apps/api/src/storage/postgres/schema/user.ts
  - apps/api/src/storage/postgres/schema/lookup.ts
  - apps/api/src/storage/postgres/schema/index.ts
  - apps/api/src/storage/postgres/index.ts
  - apps/api/src/storage/postgres/outbox.ts
  - apps/api/drizzle/0002_registration.sql
  - apps/api/drizzle/meta/0002_snapshot.json
  - apps/api/drizzle/meta/_journal.json
  - apps/api/test/storage/postgres/migrate.test.ts
  - apps/api/test/storage/registration-account.test.ts
  - apps/api/test/storage/postgres/registration-account.test.ts
allow_protected:
  - apps/api/test/storage/postgres/migrate.test.ts
verify:
  - test -s apps/api/test/storage/registration-account.test.ts
  - test -s apps/api/test/storage/postgres/registration-account.test.ts
  - pnpm -F @moneta/api exec vitest run test/storage/registration-account.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api exec vitest run --config vitest.pg.config.ts test/storage/postgres/registration-account.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api exec vitest run --config vitest.pg.config.ts test/storage/postgres/migrate.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
max_diff_lines: 750
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Define recoverable registration across email and user partitions. This is part of ROADMAP Phase 3c.

## Context

- `AGENTS.md` — INVARIANTS
- `ROADMAP.md` — Phase 3c
- `docs/server.md` § Scaling, Storage ports (D20/D23)
- `docs/identity-and-auth.md` § Identity, Email + password (OPAQUE)
- `docs/client-api.md` § Auth
- `tasks/EDGE-CASES.md` EC-133
- `apps/api/src/storage/ports/{users,lookups,outbox}.ts`

## Requirements

1. Resolve the cross-partition registration contract before coding. Provide a recoverable, idempotent uniqueness/account creation workflow compatible with INVARIANT #22 and existing partition ports.
2. Store canonical private email for future delivery (EC-133), hash for lookup, and the opaque login record; never expose the email or record in responses or logs. No pending/partial account may log in. A duplicate or interrupted registration must never replace another account credential.
3. Implement the resolved contract for memory and Postgres with a forward migration, and a shared conformance test. Keep the background delivery scheduler for 3f′. Update only the two hardcoded applied-migration counts in migrate.test.ts to three. Re-split this blocked ticket after the outbox contract is resolved if the selected workflow cannot fit the allowed paths and budget.

## Acceptance criteria

- [ ] Unit/adapter tests cover duplicate attempts, retry after interrupted stages, concurrent requests, and isolation between two emails and users.
- [ ] Integration runs registration persistence across restart with real Postgres and checks that only the winning complete account is usable.
- [ ] Unit tests cover every new export and its failure paths.
- [ ] Existing tests are unchanged except the migration-count assertions explicitly authorized above; immutable vectors are unchanged.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-63-registration-account-storage.md` passes.

## Out of scope

HTTP and email delivery. SSO (3c′), escrow endpoints (3c″), and subsequent ROADMAP phases.

## Open questions

The current `Lookups.insertIfAbsent` and `Users.create` are separate writes. The spec requires cross-partition changes via outbox, but does not specify the source of authority for unique email acquisition during synchronous registration. Resolve with the orchestrator before implementation.

- (A) Make email reservation authoritative in the lookup partition, with a durable registration operation/outbox there and idempotent user creation.
- (B) Make the user partition authoritative and use a durable user outbox plus explicit lookup reservation/finalization, with a defined way to reject a losing user and recover a stranded reservation.

Recommend (A) for a single uniqueness authority; the orchestrator must define the durable state, delivery/recovery and completion semantics. No multi-partition transaction or unjournaled pair of writes.

## Log

### 2026-12-31 — Codex — Planner

Created from the v2 design, protocol registry and current Phase 3a/3b implementation.
