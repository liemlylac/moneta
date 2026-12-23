---
id: P1b-41
title: Bind the login OPAQUE identity to the canonical email
phase: 1b
status: in-progress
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
max_diff_lines: 350
roadmap: []
claimed_by: codex
branch: task/P1b-41-opaque-login-identity
attempts: 0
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

- [ ] A client that knows only email, password and `server_name` registers and logs in
- [ ] Composed / decomposed, padded and upper-case spellings of one email log in to the same record
- [ ] Login fails with another email, another `server_name`, or a record registered under the old identity
- [ ] A login record does not verify as escrow, nor the reverse, with the same password
- [ ] `record: null` gives a reply of the same shape, and the client finish fails like a wrong password
- [ ] Existing tests change only where they build a login identity; list each in the Log
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-41-opaque-login-identity.md` passes

## Out of scope

- Server endpoints, email hashing, the client login flow (P5-50), the sealed pepper (P1b-42).

## Open questions

_None._

## Log

### 2026-12-23 — Claude — Planner

The `packages/crypto` follow-up of P2b-05a Q1, which had no ticket. P5-50 waits for it.
