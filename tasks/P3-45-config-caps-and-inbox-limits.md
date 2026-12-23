---
id: P3-45
title: Config: device, member and inbox limits as corrected by P2b-05b
phase: 3
status: todo
size: S
risk: low
tier: B
human_review: optional
depends_on: [P3-32, P2b-05b]
allowed_paths:
  - apps/api/src/config/sections/sessions.ts
  - apps/api/src/config/sections/limits.ts
  - apps/api/src/config/sections/registration.ts
  - apps/api/test/config/sections-caps.test.ts
  - moneta.example.yaml
  - ROADMAP.md
allow_protected: []
verify:
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/config/sections-caps.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match test
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 200
roadmap:
  - 3a Scaffold (NestJS/Fastify), `moneta.yaml` config + Zod validation of every key in `docs/configuration.md`
claimed_by:
branch:
attempts: 0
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

- [ ] Defaults equal the amended documentation
- [ ] `max_devices_per_user: 6` and `max_members_per_space: 7` fail with the dotted path; lower values pass
- [ ] The refused `registration` combination has a failing test, and each allowed combination a passing one
- [ ] Each inbox key has a passing and a failing input
- [ ] ROADMAP box 3a ticked in this commit
- [ ] Every export of this ticket has a test, failure paths included
- [ ] `scripts/ai/gate.sh tasks/P3-45-config-caps-and-inbox-limits.md` passes

## Out of scope

- Enforcing the limits (3c, 3c″)

## Open questions

_None._

## Log

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Created for review finding 12: the dependency on P2b-05b sits on the affected keys only, so the
rest of 3a does not wait for the blocked P2b-05d chain.
