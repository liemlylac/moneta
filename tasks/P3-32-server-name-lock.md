---
id: P3-32
title: server_name lock: store at first start, refuse to start on a different value
phase: 3
status: todo
size: S
risk: medium
tier: B
human_review: optional
depends_on: [P3-30, P3-31]
allowed_paths:
  - apps/api/src/server-name-lock/*
  - apps/api/test/server-name-lock.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api exec vitest run test/server-name-lock.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
  - pnpm lint
max_diff_lines: 250
roadmap:
  - 3a `server_name` lock
claimed_by:
branch:
attempts: 0
---

## Goal

`server_name` is permanent: the first start stores it through the `ServerMeta` port, and any
later start with a different value refuses to run before it listens.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #15, #25 ("`server_name` never changes once stored")
- `docs/server.md` § Configuration (`server_name` is configurable but immutable once used)
- `docs/configuration.md` § `server` (`server_name`, `public_base_url`)
- `apps/api/src/storage/ports/server-meta.ts` (P3-31), `apps/api/src/boot.ts` (`startupChecks`, P3-30)

## Requirements

1. `serverNameLockCheck(storage, config)`: `putServerNameIfAbsent(config.server.server_name)`;
   if the stored value differs, throw `ServerNameMismatchError` whose message names both values
   and tells the operator to keep the stored name and change `public_base_url` instead.
2. Registered as a `startupChecks` entry; runs on every role instance (all instances share the
   database, so the first to start wins and the rest compare).
3. A storage outage is an error (retry is the orchestrator's job), never "assume it matches".

## Acceptance criteria

- [ ] First start stores the name; second start with the same name passes
- [ ] A different name fails before the listen step (boot test with a probe on the port)
- [ ] Two instances starting concurrently with different names: exactly one boots
- [ ] `StorageError('unavailable')` propagates, no fallback
- [ ] `scripts/ai/gate.sh tasks/P3-32-server-name-lock.md` passes

## Out of scope

- Postgres persistence (the same code runs against it once P3-37 lands), admin override command

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a. Sits in the 3a list but needs the 3b `ServerMeta` port, so it is ordered after P3-31.
