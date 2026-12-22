---
id: P3-18
title: Config sections: registration, usernames, password, sessions, sso, escrow, terms, email
phase: 3
status: done
size: M
risk: low
tier: B
human_review: optional
depends_on: [P3-17]
allowed_paths:
  - apps/api/src/config/sections/registration.ts
  - apps/api/src/config/sections/usernames.ts
  - apps/api/src/config/sections/password.ts
  - apps/api/src/config/sections/sessions.ts
  - apps/api/src/config/sections/sso.ts
  - apps/api/src/config/sections/escrow.ts
  - apps/api/src/config/sections/terms.ts
  - apps/api/src/config/sections/email.ts
  - apps/api/test/config/sections-identity.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/config/sections-identity.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 600
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P3-18-config-sections-identity
attempts: 1
---

## Goal

Zod schemas, with the documented defaults, for every key of the account-related sections of
`moneta.yaml`, so P3-20 can assemble the root schema and the 3c tickets read typed values.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #11, #19, #25
- `docs/configuration.md` § `registration`, `usernames`, `password`, `sessions`, `sso`, `escrow`, `terms`, `email`
- `apps/api/src/config/sections/server.ts` (P3-17) — the pattern: strict schema, `duration()` / `size()`, exported `*_path` list
- `docs/identity-and-auth.md` § Discovery document (which keys are `published`)

## Requirements

1. One file per section, each exporting `<name>Schema` (Zod `.strict()`), its inferred type and its
   `secretPaths` list (`registration.shared_secret`, `registration.captcha.secret`,
   `sso.browser_providers[].client_secret`, `email.smtp_password`).
2. Defaults exactly as in the tables; `password.policy.*`, `escrow.password_min_length` (reject
   values below 8 at startup), `escrow.max_password_attempts` (1..100), `sessions` durations
   (`infinity` allowed only where documented), `registration.captcha.provider` enum with
   `site_key` required unless `none`.
3. `sso.browser_providers[]`: `discover: false` requires the endpoint keys; `pkce` is `always`
   only (reject anything else); `auto_link_by_email` is rejected as an unknown key (never
   configurable).
4. `email`: `from` required once any other key of the section is set; `smtp_port` default depends
   on `force_tls`.

## Acceptance criteria

- [x] Each section parses `{}` (or its documented minimum) to the documented defaults — one test per section table row group
- [x] Each rejection above has a failing-input test with the dotted path in the error
- [x] `registration.captcha.provider: turnstile` without `site_key` fails
- [x] `escrow.max_pin_attempts` fails as an unknown key; `escrow.max_password_attempts: 1` and `101` fail
- [x] Every function, class and schema this ticket exports has a unit test, failure paths included
- [x] `scripts/ai/gate.sh tasks/P3-18-config-sections-identity.md` passes

## Out of scope

- `sessions.max_devices_per_user`: its documented default (20) contradicts the protocol cap of 5
  until P2b-05b corrects it; P3-45 adds the key with the corrected default and bound
- Behaviour behind any key (registration, SSO, escrow flows are 3c tickets)
- The root schema and the example file (P3-20)

## Open questions

_None._

## Decisions

- `docs/configuration.md` full example uses `escrow.max_pin_attempts`; its table and
  `moneta.example.yaml` use `max_password_attempts`. Planner default (recorded in
  `tasks/QUESTIONS.md`, plan-3): follow the table. `max_pin_attempts` is rejected as an unknown key
  (a test pins this so the example file in P3-20 cannot silently keep the old name).
- Revisit if: the human wants the PIN name kept (it contradicts Q6: no digit-only PIN).

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a.

### 2026-12-22 — Claude — Planner (review round 1)

Open question moved to Decisions.

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Finding 12: `sessions.max_devices_per_user` moved to P3-45 (depends on P2b-05b), so this ticket
never encodes the stale default and does not wait for the blocked P2b-05d chain.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Added the eight sections and their tests. Gate run 1 failed on diff size only; the tests were then tightened (the file-reading test of `secretPaths` was left to P3-20's load test). Spec readings to check: (1) `discover: false` keys use the OIDC Discovery names `authorization_endpoint`, `token_endpoint`, `jwks_uri` (the docs name none), all required, rejected with `discover: true`; (2) `usernames.reserved` adds to `RESERVED_USERNAMES` of `@moneta/schema`, pattern syntax left to the consumer; lengths stay within the protocol's 3..32; (3) `allowed_emails` must compile as RegExp; (4) URLs are `https:` only (issuer, endpoints, `verify_url`, terms); session, reset and e-mail token lifetimes must be > 0; (5) provider `id` is `[a-z0-9_-]+` and unique, `client_secret` required. For P3-20: `requires_email_verification` needing `email` means `email.from !== null`.

### 2026-12-22 — Claude Sonnet 5.6 — Executor (review fix)

Added `terms.block_until_accepted` (default `false`). Re-checked every row of the eight tables: the only other key not accepted is `sessions.max_devices_per_user` (P3-45); `sso.auto_link_by_email` is rejected on purpose.

### 2026-12-22 — Claude Sonnet 5.6 — Reviewer

APPROVE at 95d5260, confirmed by the orchestrator. Documented keys and defaults complete after the block_until_accepted fix. 8/9 mutants killed. Edge cases EC-176, EC-177.
