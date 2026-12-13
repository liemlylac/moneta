---
id: P3-13
title: Sync group — WebSocket gateway pushing { walletId, newSeq } with Redis fan-out
phase: 3
status: done
size: M
risk: medium
tier: B
human_review: optional
depends_on: [P3-10]
allowed_paths:
  - apps/api/src/realtime/*
  - apps/api/src/sync/*
  - apps/api/src/app.module.ts
  - apps/api/test/realtime/*
  - apps/api/package.json
  - pnpm-lock.yaml
allow_protected: []
verify:
  - docker compose up -d
  - pnpm -F @moneta/api test -- realtime
max_diff_lines: 400
roadmap:
  - 'WebSocket gateway: pushes only `{ walletId, newSeq }`, Redis adapter for fan-out'
claimed_by:
branch:
attempts: 0
---

## Goal

Online devices learn about new records within a second, without ciphertext ever travelling over
the socket.

## Context

- `docs/sync-protocol.md` § Realtime
- `apps/api/src/sync/*` — where a successful push/rotate commits

## Requirements

1. Socket auth with the access token; on connect, join one room per wallet the user is a member of.
2. After a push or rotate **commits**, publish `{ walletId, newSeq }` via Redis pub/sub; every API
   instance forwards to its sockets in that wallet's room.
3. Message schema is exactly `{ walletId: string, newSeq: number }` — validate before emitting.
4. Removing a member (P3-09) kicks their sockets out of the room.

## Acceptance criteria

- [ ] Test: two app instances on one Redis; a push on instance 1 reaches a socket on instance 2
- [ ] Test: emitted payload has exactly the two keys
- [ ] Test: a removed member stops receiving events
- [ ] `scripts/ai/gate.sh tasks/P3-13-realtime-gateway.md` passes

## Out of scope

- Client-side reconnect logic (Phase 4).

## Open questions

_None._

## Log

### 2026-12-09 — Claude — Planner

Created.

### 2026-12-13 — Claude — Planner

Superseded by ROADMAP v2 (design adopted 2026-12-09). Not started; re-planned as new
Phase 3 tickets once Phase 1b and 2b are done. Do not execute this ticket.
