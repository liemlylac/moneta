---
id: P1b-41
title: Bind the login OPAQUE identity to the canonical email
phase: 1b
status: done
size: S
risk: high
tier: A
human_review: required
depends_on: [P1b-26, P2b-05b]
allowed_paths:
  - packages/crypto/src/opaque.ts
  - packages/crypto/src/index.ts
  - packages/crypto/test/opaque-login-identity.test.ts
  - packages/crypto/test/opaque.test.ts
  - packages/crypto/test/opaque-purpose.test.ts
  - packages/crypto/test/crypto-surface.test.ts
  - packages/crypto/test/e2e/opaque-login.test.ts
  - packages/crypto/test/e2e/opaque-escrow.test.ts
  - packages/crypto/test/e2e/recovery-and-link.test.ts
allow_protected:
  - packages/crypto/test/opaque.test.ts
  - packages/crypto/test/opaque-purpose.test.ts
  - packages/crypto/test/crypto-surface.test.ts
  - packages/crypto/test/e2e/opaque-login.test.ts
  - packages/crypto/test/e2e/opaque-escrow.test.ts
  - packages/crypto/test/e2e/recovery-and-link.test.ts
verify:
  - test -s packages/crypto/test/opaque-login-identity.test.ts
  - pnpm -F @moneta/crypto exec vitest run --passWithNoTests=false
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json
max_diff_lines: 420
roadmap: []
claimed_by: codex
branch: task/P1b-41-opaque-login-identity
attempts: 1
---

## Goal

A fresh device finishes an OPAQUE login knowing only its email, as `docs/identity-and-auth.md` says.

## Context

- `AGENTS.md` — INVARIANTS #2, #3, #11, #15
- `docs/identity-and-auth.md` § Email + password (OPAQUE), "Client identity"
- `docs/crypto-spec.md` § Recovery-key escrow (the two registrations); `docs/client-api.md` § Auth
- `packages/crypto/src/opaque.ts`: `identifiers` and `credentialId` still use `user_id` for both
- `tasks/P2b-05a-spec-api-decisions.md` Q1 (decided: A)

## Requirements

1. Login: the client identity is `login:<canonical email>` (NFKC, trimmed, lowercased); the credential
   identifier is `user_id` and only server functions take it. No client login or registration function
   takes a `userId`.
2. Escrow is unchanged: `escrow:<user_id>` for both identifiers. The server identity stays `server_name`.
   The types make a login identity without an email, or an escrow identity without a `userId`, a compile error.
3. The canonical form is computed in one exported function, applied inside the identity on both sides. An
   email that is empty after it is refused.
4. For an unknown account the server passes `record: null` and a stable credential identifier of its own;
   deriving that identifier is the server's task, not this ticket's.

## Acceptance criteria

- [x] A client that knows only email, password and `server_name` registers and logs in
- [x] Composed / decomposed, padded and upper-case spellings of one email log in to the same record
- [x] Login fails with another email, another `server_name`, or a record registered under the old identity
- [x] A login record does not verify as escrow, nor the reverse, with the same password
- [x] `record: null` gives a reply of the same shape, and the client finish fails like a wrong password
- [x] Existing tests change only where they build a login identity; list each in the Log
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-41-opaque-login-identity.md` passes

## Out of scope

- Server endpoints, email hashing, the client login flow (P5-50), the sealed pepper (P1b-42).

## Open questions

_None._

## Log

### 2026-12-23 — Claude — Planner

The `packages/crypto` follow-up of P2b-05a Q1, which had no ticket. P5-50 waits for it.

### 2026-12-23 — Executor

Read AGENTS.md #2, #3, #11 and #15, identity-and-auth § Email + password (OPAQUE),
crypto-spec § Primitives, § Password and § Recovery-key escrow, client-api § Auth, and P2b-05a Q1 and its recorded A decision.
Login uses the canonical email in the transcript and the server's user ID as the credential identifier.
Omitted purpose still selects login. The shared canonicalizer is synchronous and preserves lazy WASM loading.
Updated login fixtures in `opaque.test.ts`, `opaque-purpose.test.ts`, `crypto-surface.test.ts`,
`e2e/opaque-login.test.ts` and `e2e/opaque-escrow.test.ts`. The root surface test also covers canonicalization before WASM loads.

One gate run overlapped the diagnostic workspace test run and saw a temporary API test fixture. Removed generated fixtures after the runs.
The serial gate passed scope, typecheck, lint, formatting, all 552 crypto tests and the vector diff check.
The gate's workspace test step hit sandbox `listen EPERM` on `127.0.0.1`. Running all suites to completion exposed these existing tests:

- `apps/web/test/web-shell.test.ts` — serves from a loopback origin with no proxy.
- `apps/api/test/errors.test.ts` — cuts a started response and logs the exception.
- `apps/api/test/outbound/client.test.ts` — host/path refusal and DNS per connection, redirects/byte cap/timeout, default cap/backoff/dispatcher cleanup, CONNECT validation, and outcome counting.
- `apps/api/test/outbound/proxy.test.ts` — CONNECT pinning and DNS recheck, private destination and proxy rejection, no_proxy bypass and proxy DNS pinning, and response deadline.

### 2026-12-23 — Claude Sonnet 5.6 — Reviewer: CHANGES REQUESTED (4d49b49)

The code matches the spec. No test pinned the credential identifiers or the escrow client identity: one OPRF
key shared by login and escrow passed. Edge cases: lone-surrogate emails collide; no email length bound.

### 2026-12-23 — Claude Opus 5.6 — Executor (fix round 1)

Both purposes are now pinned against the raw library, and an empty `userId` is tested. Tests only; the
production code is unchanged. `max_diff_lines` 420 for them.

### 2026-12-23 — Claude Sonnet 5.6 — Reviewer: APPROVE (d2b5f54)

Every earlier surviving mutation is caught. Edge cases EC-264 and EC-265.
