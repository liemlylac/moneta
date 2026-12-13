---
id: P3-07
title: Auth — password change (re-wrap only, O(1))
phase: 3
status: done
size: S
risk: high
tier: A
human_review: required
depends_on: [P3-05]
allowed_paths:
  - apps/api/src/auth/*
  - apps/api/test/auth/*
allow_protected: []
verify:
  - docker compose up -d
  - pnpm -F @moneta/api test -- auth
max_diff_lines: 300
roadmap:
  - '`POST /auth/password` — updates only `authKey` + `encPrivKey`'
claimed_by:
branch:
attempts: 0
---

## Goal

Changing the password replaces only the auth hash, client salt and `encPrivKey`; no record is
touched.

## Context

- `docs/crypto-spec.md` § User keys → "Password change"
- `packages/crypto/test/scenario.test.ts` — the password-change scenario (client side)

## Requirements

1. `POST /auth/password { currentAuthKey, newSalt, newAuthKey, newEncPrivKey }` (guarded).
2. Verify `currentAuthKey`; then in one DB transaction update `client_salt`, `auth_hash`,
   `auth_salt`, `enc_priv_key`. `enc_priv_key_recovery` and `pk` are unchanged.
3. Revoke every refresh family of the user except the calling device's.

## Acceptance criteria

- [ ] Test: after change, login with old key → 401, with new key → 200 and returns new `encPrivKey`
- [ ] Test: row count and `ciphertext` of `records` are byte-identical before and after
- [ ] Test: other devices' refresh tokens are revoked, the caller's still works
- [ ] `scripts/ai/gate.sh tasks/P3-07-auth-password-change.md` passes

## Out of scope

- Recovery-code flow on the server (it is client-side: unwrap with recovery, then this endpoint).

## Open questions

_None._

## Log

### 2026-12-09 — Claude — Planner

Created.

### 2026-12-13 — Claude — Planner

Superseded by ROADMAP v2 (design adopted 2026-12-09). Not started; re-planned as new
Phase 3 tickets once Phase 1b and 2b are done. Do not execute this ticket.
