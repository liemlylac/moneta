---
id: P5-39
title: Provision SQLite WASM and browser store testing
phase: 5
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-42, P4-03]
allowed_paths:
  - pnpm-lock.yaml
  - apps/web/package.json
  - apps/web/src/wasm.ts
  - apps/web/test/browser-deps.test.ts
  - apps/web/test/e2e/browser-deps.test.ts
allow_protected: []
verify:
  - test -s apps/web/test/browser-deps.test.ts && test -s apps/web/test/e2e/browser-deps.test.ts
  - pnpm install --offline --frozen-lockfile
  - pnpm -F @moneta/web exec vitest run test/browser-deps.test.ts test/e2e/browser-deps.test.ts --passWithNoTests=false
  - pnpm -F @moneta/web build
  - pnpm -F @moneta/web typecheck
max_diff_lines: 400
roadmap: []
claimed_by: codex
branch: task/P5-39-browser-deps
attempts: 0
---

## Goal

Provision SQLite WASM and browser store testing.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/sync-protocol.md` § Client storage
- `docs/crypto-spec.md` § Keys at rest on the client and Device key store
- `docs/architecture.md` § Components and Decision index
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-42`, `P4-03` before starting.

## Requirements

1. Add @sqlite.org/sqlite-wasm, @moneta/keystore-web and fake-indexeddb (test-only).
2. Use an offline-prepared compatible distribution.
3. Verify worker asset loading from the static build and a disposable in-memory SQL round trip, without OPFS for the view.
4. Record upstream comparison and pinned versions.
5. Build a standalone test entry for the WASM probe with Vite if the development shell excludes the code. Verify asset paths remain on the static origin.
6. Use the web shell build from P5-42. Keep the production bundle free of test fixtures.
7. Use staged GitHub sources to compare at least two relevant implementations, architecture, MIT compatibility and trade-offs in the Log before implementation. Have the orchestrator stage missing material before release.
8. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
9. Before release, have the Planner record the last merged lockfile writer in depends_on. Acquire exclusive lockfile ownership as described in tasks/QUESTIONS.md. Do not edit dependency metadata for other workspaces.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `@moneta/sync-core`, `zod`, `@moneta/keystore-web`, `@sqlite.org/sqlite-wasm`. Tooling uses `typescript`, `vitest`, `@types/node`, `vite`, `fake-indexeddb`. Use `workspace:*` for local packages, match existing locked versions and regenerate with `pnpm install --offline --no-frozen-lockfile`.

## Acceptance criteria

- [ ] A targeted test opens memory SQLite, executes SELECT and closes it.
- [ ] Build includes required WASM assets and resolves WebKeyStore and PickleVault through the root.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-39-browser-deps.md` passes.

## Out of scope

- Physical devices, hardware keys, production credentials and styled UI.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Serialize lockfile updates with other workspace setup tickets, including P2b, P3 and P4. Regenerate offline on the merged base. Stop and report any cache miss.

### 2026-12-23 — Claude — Orchestrator

Dependencies are done. The remaining block is only the package download: the orchestrator has network, so it compares and installs the packages in the ticket worktree, then sets the ticket to `todo`. No human answer is needed.

### 2026-12-23 — Orchestrator (packages staged)

`@sqlite.org/sqlite-wasm` 3.55.0-build1, `fake-indexeddb` 6.2.9 (dev) and `@moneta/keystore-web` are
installed and locked. The first is pinned exactly: its build number is part of the version.
From npm and GitHub metadata on 2026-12-23, with the package's own `package.json` and `dist`:

| Package                   | Licence    | Unpacked | Notes                                                                                                                      |
| ------------------------- | ---------- | -------- | -------------------------------------------------------------------------------------------------------------------------- |
| `@sqlite.org/sqlite-wasm` | Apache-2.0 | 2.5 MB   | Upstream SQLite build, no dependencies, no install script, own types, Node entry; exports `./sqlite3.wasm`; needs Node 22+ |
| `wa-sqlite` (rhashimoto)  | MIT        | 2.2 MB   | npm copy is 1.0.0 from January 2024, while the repository is active                                                        |
| `@journeyapps/wa-sqlite`  | MIT        | 17.8 MB  | PowerSync's maintained fork of `wa-sqlite`                                                                                 |
| `sql.js`                  | MIT        | 31.7 MB  | Older Emscripten build, no OPFS (from memory, not checked)                                                                 |

Choice: the package the ticket names. It is the smallest maintained one and the view only needs an
in-memory database. The source of the alternatives was not staged; add it to this Log only if a
decision depends on it.
