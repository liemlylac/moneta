---
id: P3-28
title: ESLint: forbid direct HTTP calls in apps/api outside the outbound client
phase: 3
status: done
size: S
risk: low
tier: B
human_review: required
depends_on: [P3-16, P3-27]
allowed_paths:
  - eslint.config.js
  - apps/api/test/lint/*
allow_protected:
  - eslint.config.js
verify:
  - pnpm lint
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/lint --passWithNoTests=false
max_diff_lines: 150
roadmap: []
claimed_by: claude-sonnet-5-6
branch: task/P3-28-lint-no-direct-http
attempts: 1
---

## Goal

INVARIANT #26 becomes a mechanical check like #2 and #3: in `apps/api`, only
`src/outbound/**` may call `fetch`, `undici`, `node:http`, `node:https`, `axios`, `got`, `node-fetch`
or open a raw socket with `node:net` / `node:tls` for HTTP.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #2, #26; "Do not disable a rule to make code pass"
- `eslint.config.js` — how `CRYPTO_ONLY_IMPORTS` and per-path overrides are written; the
  root block's `no-restricted-globals` bans `parseFloat` (INVARIANT #6); P3-16's `apps/api/**`
  override (`no-extraneous-class`)
- `apps/api/src/outbound/*` (P3-27)

## Requirements

1. Add an override block for `apps/api/src/**/*.ts` (not the tests: the outbound tests start
   local HTTP servers) with `no-restricted-imports` (these modules, plus the existing INVARIANT #2
   patterns and paths reused from `CRYPTO_ONLY_IMPORTS`, because a later block replaces the
   earlier rule value) and `no-restricted-globals` (`fetch`, `XMLHttpRequest`, **and the
   `parseFloat` entry of the root block, INVARIANT #6**), messages citing INVARIANT #26. A block
   that sets `no-restricted-globals` replaces the root value, so the `parseFloat` ban must be
   repeated or it is silently lifted for `apps/api`. An override for `apps/api/src/outbound/**`
   turns off the HTTP imports and `fetch` / `XMLHttpRequest` but keeps `parseFloat` and the
   INVARIANT #2 patterns.
2. `apps/api/test/lint/direct-http.test.ts` runs ESLint programmatically on in-memory snippets and
   asserts: `fetch(` is reported in `src/anything.ts`, `import http from 'node:http'` is reported,
   the same snippets are clean when linted as `src/outbound/x.ts`, `@noble/*` is still reported in
   both, and `parseFloat('1')` is still reported in both. The snippets have no real file behind
   them, so the test runs ESLint with type-aware parsing off (an `overrideConfig` that sets
   `projectService: false`, or `allowDefaultProject` for the snippet paths); the rules under test
   need no types. The executor records which option worked in the Log.

## Acceptance criteria

- [x] `pnpm lint` is green on the current tree
- [x] The test above passes and fails if the override is removed, and fails if the `parseFloat`
      entry is dropped from the new block
- [x] `scripts/ai/gate.sh tasks/P3-28-lint-no-direct-http.md` passes

## Out of scope

- Changing any other rule; `scripts/ai/**`; the gate

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a. `eslint.config.js` is protected, hence `allow_protected` and a
human review.

### 2026-12-22 — Claude — Planner (review round 1)

The new `no-restricted-globals` block keeps the `parseFloat` ban (it would otherwise replace it), restricts only `src/`, and the lint test works without a real file.

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Finding 9: `--fail-if-no-match` on verify.

### 2026-12-23 — claude-sonnet-5-6 — Executor

Allow-lists (`allowImportNames` + `allowTypeImports`), not ban-lists: `boot.ts` keeps `createServer` (it listens), while default, namespace and any client name of http/https fail closed; net allows only `isIP*`, tls and http2 (added) nothing. `ignores` for `outbound/**` replaces the second override block (same effect, outbound keeps the root values). Test uses `disableTypeChecked` (`projectService: false`). Gate run 1 failed: `global.fetch` needs `global` declared. Not caught: `import()` of a variable or template literal, `require` via `createRequire`, `process.getBuiltinModule`, destructuring from a re-export, other HTTP libraries, the `WebSocket` / `EventSource` globals (outside the ticket's list).

### 2026-12-23 — Claude Sonnet 5.6 — Reviewer: APPROVE (f4310cf)

No rule got weaker; 20 config mutations are all caught. Edge cases EC-266 and EC-267.
