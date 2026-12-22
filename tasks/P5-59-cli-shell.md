---
id: P5-59
title: Run scripted commands with isolated software devices
phase: 5′
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-01]
allowed_paths:
  - apps/cli/package.json
  - apps/cli/src/main.ts
  - apps/cli/README.md
  - apps/cli/vite.config.ts
  - apps/cli/src/dispatch.ts
  - apps/cli/test/cli-shell.test.ts
allow_protected: []
verify:
  - test -s apps/cli/test/cli-shell.test.ts
  - pnpm -F @moneta/cli exec vitest run test/cli-shell.test.ts --passWithNoTests=false
  - pnpm -F @moneta/cli build
  - pnpm -F @moneta/cli typecheck
max_diff_lines: 500
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P5-59-cli-shell
attempts: 1
---

## Goal

Run scripted commands with isolated software devices.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5′ and Phase 6
- `docs/architecture.md` § Components and Decision index
- `docs/client-verification.md` § Warning catalogue
- `docs/identity-and-auth.md` § DPoP and Devices
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-01` before starting.

## Requirements

1. Implement the Node runner and command dispatch with an injectable session factory, separate MemoryKeyStore per actor, explicit software level and Zod-validated input via stdin.
2. Expose a deterministic test mode, structured JSON warning channel and nonzero failure exit.
3. Keep secrets off argv, logs and output.
4. Wire the actual start script using Vite build for Node and node dist/main.js.
5. Configure a Vite Node SSR build with workspace source bundled, and add the build script.
6. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `@moneta/sync-core`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`, `vite`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Run a subprocess with valid and invalid input, multiple actors and injected W3.
- [x] Assert JSON output fields, exit status and redaction.
- [x] Missing session binding fails visibly.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] No cross-module flow changes. Verify the isolated contract in the focused suite.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-59-cli-shell.md` passes.

## Out of scope

- Physical devices, hardware keys, production credentials and styled UI.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

`runCli` (`dispatch.ts`) and `main(factory)`; 19 mutations of the sources each failed the suite.
Readings for the reviewer: results, warnings and errors share stdout, told apart by `type`; a warning
does not fail the run, a malformed one does; warnings carry only the INVARIANT #3 ids (no `userId`);
test mode (`--test-mode`, the only argument) is a counting clock, keys stay random; no binding ships,
so `dist/main.js` alone says `no_session`; `start` does not build first, so Vite cannot pollute
stdout; a command's `result` schema must be closed, it is the redaction boundary. No README (size).

### 2026-12-22 — Claude Opus 5.6 — Planner (after review of 8b377f3; small decisions)

- Finding 1 accepted, with 2, 3 and 7. `max_diff_lines: 500`.
- Warning ids end at W24 (P2b-05a).
- Warnings stay id-only: CLI output ends up in CI logs, so INVARIANT #3 applies to it. The binding
  ticket maps contact and server warnings to the ids it has. Revisit if: the hostile suites cannot tell
  who is affected.
- "Deterministic test mode" means the clock only; keys and ids stay random.

### 2026-12-22 — Claude Sonnet 5.6 — Executor (review findings)

Findings 1, 2, 3, 7 and W24 done; gate passed on run 2 (run 1: one lint error). Every named mutation
fails the suite. Readings: `main()` exits 1 at once on an uncaught error, without `close()` (sessions
and their keys are in memory only); `dist/main` without extension runs; the separate
`unhandledRejection` handler is tested with `--unhandled-rejections=none`.
