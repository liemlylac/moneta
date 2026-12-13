---
id: P3-08
title: Rate limiting with @nestjs/throttler backed by Redis
phase: 3
status: done
size: S
risk: low
tier: C
human_review: optional
depends_on: [P3-04]
allowed_paths:
  - apps/api/src/throttle/*
  - apps/api/src/app.module.ts
  - apps/api/test/throttle/*
  - apps/api/package.json
  - pnpm-lock.yaml
allow_protected: []
verify:
  - docker compose up -d redis
  - pnpm -F @moneta/api test -- throttle
max_diff_lines: 250
roadmap:
  - Rate limiting via `@nestjs/throttler` + Redis
claimed_by:
branch:
attempts: 0
---

## Goal

Brute force on auth endpoints is throttled, and limits are shared across API instances via Redis.

## Context

- `apps/api/src/app.module.ts`, `apps/api/src/config.ts`
- `@nestjs/throttler` docs — use a Redis storage adapter

## Requirements

1. Global default: 120 requests / minute per user (or per IP when unauthenticated).
2. Stricter on `/auth/prelogin`, `/auth/login`, `/auth/register`, `/auth/password`:
   10 / minute per IP **and** per email.
3. Limits configurable via env with these defaults.
4. 429 response body: `{ "error": "rate_limited" }` — nothing else.

## Acceptance criteria

- [ ] Test: 11th login attempt within a minute → 429
- [ ] Test: two app instances sharing Redis share the counter
- [ ] `scripts/ai/gate.sh tasks/P3-08-rate-limiting.md` passes

## Out of scope

- Changing any auth logic.

## Open questions

_None._

## Log

### 2026-12-09 — Claude — Planner

Created. Tier C candidate — fully specified and isolated.

### 2026-12-13 — Claude — Planner

Superseded by ROADMAP v2 (design adopted 2026-12-09). Not started; re-planned as new
Phase 3 tickets once Phase 1b and 2b are done. Do not execute this ticket.
