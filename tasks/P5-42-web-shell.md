---
id: P5-42
title: Build a separate static web development shell
phase: 5
status: review
size: M
risk: low
tier: B
human_review: optional
depends_on: [P5-01]
allowed_paths:
  - apps/web/package.json
  - apps/web/src/main.ts
  - apps/web/README.md
  - apps/web/vite.config.ts
  - apps/web/index.html
  - apps/web/src/routes.ts
  - apps/web/test/web-shell.test.ts
allow_protected: []
verify:
  - test -s apps/web/test/web-shell.test.ts
  - pnpm -F @moneta/web exec vitest run test/web-shell.test.ts --passWithNoTests=false
  - pnpm -F @moneta/web build
  - pnpm -F @moneta/web typecheck
max_diff_lines: 400
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P5-42-web-shell
attempts: 0
---

## Goal

Build a separate static web development shell.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5 and Phase 5′
- `docs/architecture.md` § Components and Decision index
- `docs/identity-and-auth.md` § Discovery and self-hosting and Discovery document
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-01` before starting.

## Requirements

1. Use Vite, plain DOM and TypeScript.
2. Add index.html and src/main.ts with a dev-only route registry for server, account, wallet, trust and sync progress screens.
3. Keep navigation and transient state in memory.
4. Include a typed injectable screen factory and empty shell for production.
5. Never mount from apps/api or embed deployment settings.
6. Add dev and build scripts for Vite.
7. Exercise a local origin separate from the API with no external server connection.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `@moneta/sync-core`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`, `vite`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Exercise route selection, missing route and dev-off behavior.
- [x] Build static dist/index.html and assert dev screen sentinels are absent from the production JS.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] No cross-module flow changes. Verify the isolated contract in the focused suite.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-42-web-shell.md` passes.

## Out of scope

- Physical devices, hardware keys, production credentials and styled UI.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Added the Vite shell: `index.html`, `src/routes.ts` (`createShell` over an injected screen registry,
`devScreens` placeholders), `src/main.ts`, `vite.config.ts`, `dev`/`build` scripts, README. Gate
passes on the first run. Mutations of the DEV switch, route selection, missing route, host and mount
element each fail the focused suite.

Readings: "dev-only" is the `import.meta.env.DEV` switch in `main.ts`, so the bundler drops
`devScreens` from production; "empty shell" is an empty registry (no navigation buttons, blank view).
The local origin is `127.0.0.1:5173` with `strictPort` and no proxy. The build test runs Vite in a
child process because Vitest's `NODE_ENV=test` would produce a dev build.

No `ROADMAP.md` box: the ticket's `roadmap` is empty.
