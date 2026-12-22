---
id: P3-44
title: Follow-ups to the API scaffold: dev script, error envelope, failure-path tests
phase: 3
status: done
size: M
risk: low
tier: B
human_review: optional
depends_on: [P3-16]
allowed_paths:
  - apps/api/README.md
  - apps/api/package.json
  - apps/api/tsconfig.json
  - apps/api/src/app.ts
  - apps/api/src/main.ts
  - apps/api/src/errors/*
  - apps/api/test/errors.test.ts
  - apps/api/test/dev-script.test.ts
  - pnpm-lock.yaml
  - apps/api/test/app-factory.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/app-factory.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match test
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 420
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P3-44-api-scaffold-followups
attempts: 2
---

## Goal

P3-16 was implemented before the review asked for failure-path tests of every export and for verify
commands that cannot pass when the package is missing. Its review then found that the dev script
breaks as soon as `src` imports a workspace package and that only 404 answers in the documented error
form. This ticket closes all of it before other server tickets build on the scaffold.

## Context

Read before starting:

- `apps/api/src/app.ts`, `app.module.ts`, `health/*`, `apps/api/test/*` (P3-16)
- `tasks/P2b-15b-spec-unversioned-routes.md`

## Requirements

1. New test file: `createApp` rejects when a provider factory in `modules` throws (and does not exit
   the process); `AppModule.register()` with and without imports; `HEALTH_PATH` value.
2. README: the health route is provisional until P2b-15b writes it into the spec at the end of
   Phase 2b.

3. `dev` script: the workspace packages export TypeScript source, so plain `node dist/main.js` fails
   with `ERR_MODULE_NOT_FOUND` once `src` imports one. Run the app through a loader that resolves
   TypeScript source and emits decorator metadata (compare the maintained options, e.g. the swc
   register hook; `tsx` emits no decorator metadata), and drop dependencies that end up unused.
4. One global exception filter answers every error with the body of `docs/sync-protocol.md` § Errors
   (`code`, `message`, `retryable`) and the status and code of its table: a fixed message per code,
   never text from the exception or the request. An unknown exception is a 500 with a code of its own
   (`internal_error`, `retryable: true`); it is passed to the injected logger, never swallowed. Fastify
   errors raised before Nest (bad URL, over-long parameter, malformed or too large body, unsupported
   media type) use the same envelope and do not echo the URL.

## Acceptance criteria

- [x] `test/dev-script.test.ts` starts the dev command's loader on a small entry that imports
      `@moneta/observability` and uses constructor injection, and it runs
- [x] 400 (malformed JSON, bad URL), 404, 413, 415 and 500 all answer the documented envelope; none
      contains the URL, body or exception text; the 500 reaches the logger

- [x] The failure and export tests of requirement 1 pass
- [x] `pnpm -F @moneta/api --fail-if-no-match test` passes
- [x] `scripts/ai/gate.sh tasks/P3-44-api-scaffold-followups.md` passes

## Out of scope

- Changing existing tests; configuration, port and bind address (P3-30); log format (P3-23)

## Open questions

_None._

## Log

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Created for review findings 7 and 9 (the P3-16 branch already exists, so its ticket is not edited).

### 2026-12-22 — Claude Opus 5.6 — Planner

Extended with the P3-16 review findings 1-3. P3-17 now depends on this ticket: both edit
`apps/api/package.json`, and P3-17 is the first to import a workspace package.
`internal_error` is new to the error table; endpoints may add codes (sync-protocol § Errors).

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Loader: `@swc-node/register` (MIT, same `@swc/core` as the tests, reads tsconfig decorators, maps `.js` to `.ts`; uses `module.register`). Rejected: `@oxc-node/core` (MIT, fewer dependencies but a second compiler), `ts-node` (MIT, slower release pace), `tsx` (no metadata, removed). Readings: 413/414/415 and other 4xx outside the table keep their status with `malformed_request`; other non-table statuses become 500 `internal_error`. Without an injected logger (also `logger: false`) only exception class and code are logged; an injected logger gets the raw exception and must redact it (P3-23). Review: `frameworkErrors` replaces the Nest adapter's one, so its built-in security-header hook would skip these two errors. Throwers of 429/503 must set `Retry-After`. Follow-up, not listed in requirement 4: socket-level client errors and Fastify's 503 while closing still use Fastify's own bodies. Gate: the first two runs failed only on diff size; tests were compacted.

### 2026-12-22 — Claude Sonnet 5.6 — Reviewer

APPROVE at `f8d3c2e`; orchestrator confirmed. 17 of 19 mutants killed; the survivors are the
`writableEnded` guard and the explicit `Content-Type`. Follow-ups: EC-170..EC-172.
