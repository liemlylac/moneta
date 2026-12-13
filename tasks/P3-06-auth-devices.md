---
id: P3-06
title: Auth — list and revoke devices
phase: 3
status: done
size: S
risk: medium
tier: B
human_review: optional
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
  - '`GET /auth/devices`, `DELETE /auth/devices/:id`'
claimed_by:
branch:
attempts: 0
---

## Goal

A user can see their devices and revoke one, which immediately locks that device out.

## Context

- `apps/api/src/auth/*` — `AuthGuard`, refresh-token families (P3-04, P3-05)

## Requirements

1. `GET /auth/devices` → `[{ id, name, createdAt, lastSeenAt, current }]` for the caller only.
2. `DELETE /auth/devices/:id` → sets `revoked_at`, revokes that device's refresh family. Only the
   owner of the device may do this; unknown or foreign id → 404.
3. `AuthGuard` updates `last_seen_at` at most once per minute per device.

## Acceptance criteria

- [ ] Test: user A cannot list or revoke user B's devices
- [ ] Test: after revoking device 2, its access token → 401 and its refresh → 401
- [ ] `scripts/ai/gate.sh tasks/P3-06-auth-devices.md` passes

## Out of scope

- Push notifications to the revoked device.

## Open questions

_None._

## Log

### 2026-12-09 — Claude — Planner

Created.

### 2026-12-13 — Claude — Planner

Superseded by ROADMAP v2 (design adopted 2026-12-09). Not started; re-planned as new
Phase 3 tickets once Phase 1b and 2b are done. Do not execute this ticket.
