---
id: P3-42
title: Replace provisional Role/ROLE_PREFIXES, discovery path and protocol ceilings with @moneta/protocol
phase: 3
status: todo
size: S
risk: medium
tier: B
human_review: optional
depends_on: [P2b-10, P2b-13, P3-19, P3-24, P3-39]
allowed_paths:
  - apps/api/src/roles/roles.ts
  - apps/api/src/roles/unversioned.ts
  - apps/api/src/config/ceilings.ts
  - apps/api/test/protocol-drift.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api exec vitest run test/protocol-drift.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api test
  - pnpm -F @moneta/api typecheck
  - pnpm lint
max_diff_lines: 200
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

`apps/api` has one source for the role table, the discovery path and the protocol ceilings:
`@moneta/protocol`. P3-19 and P3-24 had to copy them because the protocol package did not exist
yet; this removes the copies so the two tables cannot drift.

## Context

Read before starting:

- `AGENTS.md` — INVARIANT #23
- `packages/protocol/src/endpoint.ts` (`Role`, `ROLE_PREFIXES`), `discovery.ts` (`DISCOVERY_PATH`),
  `sync.ts` (`MAX_PULL_LIMIT`, `MAX_PUSH_RECORDS`) (P2b-10, P2b-13)
- `apps/api/src/roles/*` (P3-24), `apps/api/src/config/ceilings.ts` (P3-19)

## Requirements

1. `roles.ts` re-exports `Role` and `ROLE_PREFIXES` from `@moneta/protocol` (keeping the names
   P3-24 code imports); `unversioned.ts` takes `DISCOVERY_PATH` from the protocol; `ceilings.ts`
   re-exports the protocol ceilings under the names P3-19 uses.
2. `test/protocol-drift.test.ts`: fails if the roles of `docs/server.md`'s table (listed in the
   test) and the keys of `ROLE_PREFIXES` differ in either direction; if any `ENDPOINTS` entry's
   path is not accepted by P3-24's route-ownership check for its role; and pins `DISCOVERY_PATH`,
   `MAX_PULL_LIMIT` and `MAX_PUSH_RECORDS`.
3. If the protocol table differs from what P3-24 encoded, the ticket records the difference in the
   Log and adapts the call sites inside the allowed paths, or blocks with a question.

## Acceptance criteria

- [ ] No literal copy of the role table, `/.well-known/moneta/server` or `500` ceilings remains in `apps/api/src`
- [ ] The drift test passes and fails when a role is removed from either table (shown by a temporary edit noted in the Log)
- [ ] `scripts/ai/gate.sh tasks/P3-42-protocol-constants-in-api.md` passes

## Out of scope

- Any new endpoint or role behaviour

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner (review round 1)

Created: P3-24 and P3-19 copy values that Phase 2b defines in `@moneta/protocol`; the review asked for a drift test or follow-up.
