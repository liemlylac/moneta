---
id: P3-48
title: Apply the SSO, reserved-name and S3 credential decisions to the config
phase: 3
status: review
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
  - moneta.example.yaml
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
claimed_by: Claude Sonnet 5.6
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

- [x] An `s3` block without either credential fails naming the key
- [x] `max_record_size: 64K` passes, `65K` fails naming the key
- [x] `admin*` passes; `Admin`, `*` and an empty entry fail

- [x] Every new or changed export has a unit test, failure paths included
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-48-config-decisions.md` passes

## Open questions

1. (Answered: A, see Log.) Requiring both `media.s3` credentials (requirement 1) breaks `moneta.example.yaml`: it uses
   `driver: s3` with no credentials, so it no longer loads and 3 tests of `example.test.ts` fail.
   The file is not in `allowed_paths`.
   - (A) Add `moneta.example.yaml` to `allowed_paths`; give its `s3` block, and the docs full example,
     an `access_key_id` and a `secret_access_key_path: secrets/s3_secret_access_key`; update the
     secret-file count in `example.test.ts` from 3 to 4. Recommended.
   - (B) Add `moneta.example.yaml` to `allowed_paths` and switch both examples to `driver: local`.

## Log

### 2026-12-22 — Claude Opus 5.6 — Planner

Created from the human's answers of 2026-12-22 (`tasks/QUESTIONS.md` § Answered).

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Blocked on open question 1 (checked by making both credentials required and running `test/config`).
Done and committed: requirements 2 and 4, and requirement 3 except the S3 parts (endpoint names, `*`,
`max_password_attempts`, record ceiling). Left: requirement 1 and the S3 parts of requirement 3.
Reading: an entry made only of `*` (`**` too) is refused, as it reserves every name like `*`.

### 2026-12-22 — Claude Opus 5.6 — Planner (autonomous decision)

Open question 1 → A. `moneta.example.yaml` joins `allowed_paths`; it and the docs full example get
`access_key_id` and `secret_access_key_path: secrets/s3_secret_access_key`, and `example.test.ts`
counts four secret files. An entry of only `*` characters in `reserved` stays refused.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Requirement 1 and the S3 parts of requirement 3 are done. The loader already declares
`media.s3.secret_access_key` in `secretPaths`, so the `_path` form works (covered by
`example.test.ts` and `sections-infra-b.test.ts`). `access_key_id` has no `_path` form.
