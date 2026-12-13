---
id: P3-04
title: Auth — prelogin, register, login, access tokens and the auth guard
phase: 3
status: done
size: L
risk: high
tier: A
human_review: required
depends_on: [P3-02, P3-03]
allowed_paths:
  - apps/api/src/auth/*
  - apps/api/src/app.module.ts
  - apps/api/src/config.ts
  - apps/api/test/auth/*
  - apps/api/test/helpers/*
  - apps/api/package.json
  - pnpm-lock.yaml
allow_protected: []
verify:
  - docker compose up -d
  - pnpm -F @moneta/api test -- auth
max_diff_lines: 600
roadmap:
  - '`POST /auth/register` — accepts `authKey`, `salt`, `pk`, `encPrivKey`, `encPrivKeyRecovery`'
  - '`POST /auth/login` → access token (15 minutes) + refresh token (rotation)'
claimed_by:
branch:
attempts: 0
---

## Goal

A client using `@moneta/crypto` can register and log in, and every later endpoint can rely on an
`AuthGuard` that yields `{ userId, deviceId }`.

## Context

- `AGENTS.md` — INVARIANTS #2, #3
- `docs/crypto-spec.md` § Key derivation, § User keys
- `ROADMAP.md` Phase 3 § Auth
- `packages/crypto/src/server.ts` (from P3-03), `apps/api/src/db/*` (from P3-02)

## Requirements

1. `POST /auth/prelogin { email }` → `{ salt }` (base64). Unknown email returns
   `hmacSha256(PRELOGIN_SECRET, email)[0..16]` so responses don't reveal who is registered.
   This endpoint is part of the auth group (the client needs its salt to derive `authKey`).
2. `POST /auth/register { email, salt, authKey, pk, encPrivKey, encPrivKeyRecovery, deviceName }`
   — store `hashAuthKey(authKey)`; never store or log `authKey`. Creates the first device and
   returns the same body as login.
3. `POST /auth/login { email, authKey, deviceName }` → `{ accessToken, refreshToken, deviceId,
userId, pk, encPrivKey }`. Wrong email and wrong key return the same 401.
4. Access token: JWT, 15 minutes, claims `sub`=userId, `did`=deviceId. Refresh token: opaque
   `randomToken()`, stored hashed in Redis keyed by device with a family id (rotation logic is P3-05;
   this ticket only issues and stores).
5. `AuthGuard` + `@CurrentUser()` decorator; rejects revoked devices.
6. All request bodies validated with Zod; bytes as base64 strings with exact expected lengths.

## Acceptance criteria

- [ ] Test (real Postgres + Redis): register → login with keys derived by `@moneta/crypto`
      `deriveKeys()` → guarded test route returns the right `userId`/`deviceId`
- [ ] Test: prelogin for unknown email returns a stable salt that is identical across calls
- [ ] Test: wrong password → 401 with the same body as unknown email
- [ ] Test: no log line produced during register/login contains `authKey` or `encPrivKey` values
- [ ] `scripts/ai/gate.sh tasks/P3-04-auth-register-login.md` passes

## Out of scope

- Refresh/logout (P3-05), devices list (P3-06), password change (P3-07), rate limiting (P3-08).

## Open questions

_None (depends on the email decision in P3-02)._

## Log

### 2026-12-09 — Claude — Planner

Created. Added `/auth/prelogin`, not listed in ROADMAP but required by the key-derivation flow.

### 2026-12-13 — Claude — Planner

Superseded by ROADMAP v2 (design adopted 2026-12-09). Not started; re-planned as new
Phase 3 tickets once Phase 1b and 2b are done. Do not execute this ticket.
