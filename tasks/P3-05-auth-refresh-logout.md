---
id: P3-05
title: Auth — refresh token rotation with reuse detection, and logout
phase: 3
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-04]
allowed_paths:
  - apps/api/src/auth/*
  - apps/api/test/auth/*
max_diff_lines: 400
allow_protected: []
verify:
  - docker compose up -d
  - pnpm -F @moneta/api test -- auth
roadmap:
  - '`POST /auth/refresh`, `POST /auth/logout`'
claimed_by:
branch:
attempts: 0
---

## Goal

Refresh tokens rotate on every use; presenting an already-used token revokes the whole family
(stolen-token detection).

## Context

- `apps/api/src/auth/*` from P3-04 — token storage layout in Redis
- `.env.example` — `REFRESH_TOKEN_TTL`

## Requirements

1. `POST /auth/refresh { refreshToken }` → new `{ accessToken, refreshToken }`; old token invalid.
2. Reuse of a rotated token → revoke every token in its family, return 401.
3. `POST /auth/logout` (guarded) → revoke the current device's family.
4. Redis keys store only `hmacSha256` of tokens, with TTL = `REFRESH_TOKEN_TTL`.

## Acceptance criteria

- [ ] Test: refresh twice in sequence works; replaying the first token → 401 and the second
      token is now also invalid
- [ ] Test: after logout, refresh → 401
- [ ] Test: Redis contains no raw token string
- [ ] `scripts/ai/gate.sh tasks/P3-05-auth-refresh-logout.md` passes

## Out of scope

- Device listing/deletion (P3-06).

## Open questions

_None._

## Log

### 2026-12-09 — Claude — Planner

Created.

### 2026-12-13 — Claude — Planner

Superseded by ROADMAP v2 (design adopted 2026-12-09). Not started; re-planned as new
Phase 3 tickets once Phase 1b and 2b are done. Do not execute this ticket.
