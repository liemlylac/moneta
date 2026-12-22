---
id: P3-28
title: ESLint: forbid direct HTTP calls in apps/api outside the outbound client
phase: 3
status: todo
size: S
risk: low
tier: B
human_review: required
depends_on: [P3-27]
allowed_paths:
  - eslint.config.js
  - apps/api/test/lint/*
allow_protected:
  - eslint.config.js
verify:
  - pnpm lint
  - pnpm -F @moneta/api exec vitest run test/lint --passWithNoTests=false
max_diff_lines: 150
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

INVARIANT #26 becomes a mechanical check like #2 and #3: in `apps/api`, only
`src/outbound/**` may call `fetch`, `undici`, `node:http`, `node:https`, `axios`, `got`, `node-fetch`
or open a raw socket with `node:net` / `node:tls` for HTTP.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #2, #26; "Do not disable a rule to make code pass"
- `eslint.config.js` — how `CRYPTO_ONLY_IMPORTS` and per-path overrides are written
- `apps/api/src/outbound/*` (P3-27)

## Requirements

1. Add an override block for `apps/api/**/*.ts` with `no-restricted-imports` (these modules) and
   `no-restricted-globals` (`fetch`, `XMLHttpRequest`), messages citing INVARIANT #26; an
   override for `apps/api/src/outbound/**` turns them off. Keep the existing INVARIANT #2 patterns
   in the `apps/api` block (a later `no-restricted-imports` block replaces the earlier one in ESLint).
2. `apps/api/test/lint/direct-http.test.ts` runs ESLint programmatically on in-memory snippets and
   asserts: `fetch(` is reported in `src/anything.ts`, `import http from 'node:http'` is reported,
   the same snippets are clean when linted as `src/outbound/x.ts`, and `@noble/*` is still reported.

## Acceptance criteria

- [ ] `pnpm lint` is green on the current tree
- [ ] The test above passes and fails if the override is removed
- [ ] `scripts/ai/gate.sh tasks/P3-28-lint-no-direct-http.md` passes

## Out of scope

- Changing any other rule; `scripts/ai/**`; the gate

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a. `eslint.config.js` is protected, hence `allow_protected` and a
human review.
