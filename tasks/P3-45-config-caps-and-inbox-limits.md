---
id: P3-45
title: Config: device, member and inbox limits as corrected by P2b-05b
phase: 3
status: done
size: S
risk: low
tier: B
human_review: optional
depends_on: [P3-32, P2b-05b]
allowed_paths:
  - apps/api/src/config/sections/sessions.ts
  - apps/api/src/config/sections/limits.ts
  - apps/api/src/config/ceilings.ts
  - apps/api/src/config/schema.ts
  - apps/api/test/config/sections-caps.test.ts
  - apps/api/test/config/sections-infra.test.ts
  - apps/api/test/config/sections-identity.test.ts
  - apps/api/test/config/schema.test.ts
  - moneta.example.yaml
  - ROADMAP.md
allow_protected:
  - apps/api/test/config/sections-infra.test.ts
  - apps/api/test/config/sections-identity.test.ts
  - apps/api/test/config/schema.test.ts
verify:
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/config/sections-caps.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match test
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 200
roadmap:
  - 3a Scaffold (NestJS/Fastify), `moneta.yaml` config + Zod validation of every key in `docs/configuration.md`
claimed_by: claude-opus-5-6
branch: task/P3-45-config-caps
attempts: 1
---

## Goal

The keys whose documented values P2b-05b changes or adds get their schema, so every key of
`docs/configuration.md` validates. Last ticket of 3a.

## Context

Read before starting:

- `docs/configuration.md` § `sessions`, § `limits` (as amended by P2b-05b)
- `docs/identity-and-auth.md` § Devices, `docs/spaces.md` § Spaces (the protocol caps: 5 devices, 6 users)
- `apps/api/src/config/sections/sessions.ts` (P3-18), `limits.ts` (P3-19)

## Requirements

1. `sessions.max_devices_per_user`: default and upper bound as amended (at most 5).
2. `limits.max_members_per_space`: default and upper bound as amended (at most 6).
3. `limits.inbox_message_ttl` (`7d`, `duration()`), `limits.max_inbox_message_size` (`64K`,
   `size()`), `limits.max_inbox_messages_per_device` (`1000`, at least 1). If P2b-05b wrote other
   names or values, the document wins and the Log says so.
4. `registration.hide_email_in_use: true` with `email` registration and
   `requires_email_verification: false` is refused at startup; the error names both keys.
5. A setting may lower a protocol cap, never raise it.

## Acceptance criteria

- [x] Defaults equal the amended documentation
- [x] `max_devices_per_user: 6` and `max_members_per_space: 7` fail with the dotted path; lower values pass
- [x] The refused `registration` combination has a failing test, and each allowed combination a passing one
- [x] Each inbox key has a passing and a failing input
- [x] ROADMAP box 3a ticked in this commit
- [x] Every export of this ticket has a test, failure paths included
- [x] `scripts/ai/gate.sh tasks/P3-45-config-caps-and-inbox-limits.md` passes

## Out of scope

- Enforcing the limits (3c, 3c″)

## Open questions

_None._

## Log

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Created for review finding 12: the dependency on P2b-05b sits on the affected keys only, so the
rest of 3a does not wait for the blocked P2b-05d chain.

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision)

Small, process only. Three existing tests pin the full default objects, or use the pair that requirement 4 now refuses, so
they are in `allow_protected`: new keys added; two cases that
expected the then unknown keys to fail now use a value above the cap. The rule of requirement 4 spans two sections, so it
sits in `schema.ts` beside the other cross-section rules instead of `registration.ts`; the caps sit in `ceilings.ts`.

### 2026-12-23 — Claude Opus 5.6 — Executor

Reading: "email registration" is `registration.enabled` and `password.enabled` (`docs/configuration.md` § password:
`false` = no email + password sign-up), so an SSO-only server may keep the pair. The refused key is
`registration.hide_email_in_use`; the reason names the other one. The member cap is `MAX_MEMBERS` of `@moneta/crypto`.
The inbox keys have no protocol cap in the documents, only a lower bound of 1.

### 2026-12-23 — Claude Sonnet 5.6 — Reviewer: APPROVE (c141faa)

API tests (871), typecheck and scope checks pass; all 25 mutations of the changed lines are caught; defaults and bounds
match `docs/configuration.md`. One documented key still has no schema: `outbound.object_storage` (EC-293), added with the
S3 driver in 3g. Box 3a is ticked with that exception. Merged by the orchestrator.
