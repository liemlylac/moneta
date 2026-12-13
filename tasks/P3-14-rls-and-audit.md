---
id: P3-14
title: Row-Level Security as a second line of defence, plus metadata-only audit log
phase: 3
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-11]
allowed_paths:
  - apps/api/src/db/*
  - apps/api/drizzle/*
  - apps/api/src/audit/*
  - apps/api/src/auth/*
  - apps/api/src/sync/*
  - apps/api/src/app.module.ts
  - apps/api/test/db/*
  - apps/api/test/audit/*
allow_protected: []
verify:
  - docker compose up -d
  - pnpm -F @moneta/api test
max_diff_lines: 500
roadmap:
  - Row-Level Security as a second line of defence
  - An audit table that records metadata only
claimed_by:
branch:
attempts: 0
---

## Goal

Even if an endpoint forgets a membership check, Postgres refuses to return another user's rows;
security-relevant actions are recorded without any payload.

## Context

- `AGENTS.md` — INVARIANT #3 (allowed log fields)
- `apps/api/src/db/*` — schema from P3-02

## Requirements

1. The API connects as a non-owner role; each request runs in a transaction with
   `SET LOCAL app.user_id = '<uuid>'`.
2. RLS policies: `records`, `wallet_members`, `attachments`, `wallets` visible/writable only to
   members (writes: per role). `users` row only to self, except `pk`/`id` lookup used by P3-09.
3. Audit actions: register, login, login_failed, refresh_reuse, password_change, device_revoke,
   wallet_create, member_add, member_remove, key_rotate. Columns from P3-02 only.

## Acceptance criteria

- [ ] Test: a raw query run as user A with RLS on cannot read B's records even without a WHERE
- [ ] Test: all existing API tests still pass with RLS enabled
- [ ] Test: every listed action writes exactly one audit row with no other columns filled
- [ ] `scripts/ai/gate.sh tasks/P3-14-rls-and-audit.md` passes

## Out of scope

- Audit log retention/rotation.

## Open questions

_None._

## Log

### 2026-12-09 — Claude — Planner

Created.

### 2026-12-13 — Claude — Planner

Superseded by ROADMAP v2 (design adopted 2026-12-09). Not started; re-planned as new
Phase 3 tickets once Phase 1b and 2b are done. Do not execute this ticket.
