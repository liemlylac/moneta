---
id: P3-48
title: Apply the SSO, reserved-name and S3 credential decisions to the config
phase: 3
status: in-progress
size: S
risk: low
tier: B
human_review: optional
depends_on: [P3-20]
allowed_paths:
  - apps/api/src/config/sections/media.ts
  - apps/api/src/config/sections/usernames.ts
  - apps/api/src/config/sections/limits.ts
  - apps/api/src/config/ceilings.ts
  - apps/api/test/config/*
  - docs/configuration.md
allow_protected:
  - docs/configuration.md
  - apps/api/test/config/sections-infra-b.test.ts
  - apps/api/test/config/sections-identity.test.ts
  - apps/api/test/config/sections-infra.test.ts
  - apps/api/test/config/example.test.ts
  - apps/api/test/config/fixtures/*
verify:
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/config
max_diff_lines: 240
roadmap: []
claimed_by: codex
branch: task/P3-48-config-decisions
attempts: 0
---

## Goal

The config and its documentation match the decisions in `tasks/QUESTIONS.md` § Config gaps.

## Context

- `tasks/QUESTIONS.md` § Decided without the human, "Config gaps"; `docs/configuration.md`
- `AGENTS.md` INVARIANTS #19, #25; EC-177, EC-179

## Requirements

1. `media.s3.access_key_id` and `secret_access_key` are required strings.
2. `usernames.reserved` entries match `^[a-z0-9._*-]+$` and are not `*` alone. Matching belongs to the
   username claim ticket.
3. `docs/configuration.md`: name the three SSO endpoint keys, define `*` in `reserved`, mark both S3
   credentials required, and fix the full example (S3 credentials, `max_password_attempts`).
4. `limits.max_record_size` is at most the protocol ceiling `MAX_RECORD_SIZE = 65536` (in `ceilings.ts`,
   and in the docs table), like `max_records_per_push`.

## Out of scope

- Matching usernames, S3 wiring, new SSO keys

## Acceptance criteria

- [ ] An `s3` block without either credential fails naming the key
- [ ] `max_record_size: 64K` passes, `65K` fails naming the key
- [ ] `admin*` passes; `Admin`, `*` and an empty entry fail

- [ ] Every new or changed export has a unit test, failure paths included
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-48-config-decisions.md` passes

## Open questions

_None._

## Log

### 2026-12-22 — Claude Opus 5.6 — Planner

Created from the human's answers of 2026-12-22 (`tasks/QUESTIONS.md` § Answered).
