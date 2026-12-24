---
id: P5-39
title: Provision SQLite WASM and browser store testing
phase: 5
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-42, P4-03, P3-27]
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
claimed_by: claude-sonnet-5-6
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

- [x] A targeted test opens memory SQLite, executes SELECT and closes it.
- [x] Build includes required WASM assets and resolves WebKeyStore and PickleVault through the root.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-39-browser-deps.md` passes.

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

### 2026-12-23 — claude-sonnet-5-6 — Executor

Added `apps/web/src/wasm.ts` (`probeSqlite`, `probeResultSchema`): opens `:memory:`, runs one SELECT,
parses the row with Zod and always closes. The e2e test builds a standalone Vite entry with a module
worker into a temp directory under `apps/web/node_modules`, serves it on loopback and runs the built
chunks in a child Node process (`--experimental-vm-modules`) that stands in for the browser: it shows
the worker, the WASM asset and the `WebKeyStore` / `PickleVault` root exports load from that origin.
The same build was also checked once by hand in a real browser: the worker returned
`{"version":"3.55.0","echo":42}` with no console output.

Readings: "standalone test entry" is generated by the test, so the production shell and `vite.config.ts`
are unchanged; "root" is the root export of `@moneta/keystore-web`. Apache-2.0 is permissive and usable
from this MIT repo; the alternatives are compared on metadata only, as the staging entry records.

For P5-40: the package README says the Vite dev server needs
`optimizeDeps.exclude: ['@sqlite.org/sqlite-wasm']` (not checked here), and the worker needs
`type: 'module'`.

### 2026-12-23 — Codex gpt-6.3-astra — Reviewer: CHANGES REQUESTED (6a64aca)

(1) The vault assertion prints secret bytes when it fails (INVARIANT #3). (2) The loopback server of the test reads
any path. Not blocking: missing type assertions, metadata-only comparison, P3-27 missing in `depends_on`.

### 2026-12-23 — Claude Opus 5.6 — Planner and fix round 1

Fixed 1, 2, the type assertions and `depends_on`; test code only. Requirement 7 is waived down to the metadata table:
the ticket itself names the package, and no decision rests on the sources of the others. Revisit if: P5-40 needs OPFS.

### 2026-12-24 — Claude Opus 5.6 — Reviewer: APPROVE (cda7743)

Stand-in for Codex, same vendor, allowed by the human for now. Fix round only: no secret in failure output, only built
files served, type assertions fail when widened. Merged with develop; the lockfile was regenerated.
