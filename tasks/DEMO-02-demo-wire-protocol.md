---
id: DEMO-02
title: Demo server speaks the v1 wire protocol and v2 payloads
phase: demo
status: review
size: M
risk: medium
tier: B
human_review: optional
depends_on: [P2b-08, P2b-10, DEMO-03]
allowed_paths:
  - apps/demo/src/*
  - apps/demo/test/wire.test.ts
  - apps/demo/package.json
  - apps/demo/README.md
  - apps/demo/index.html
  - pnpm-lock.yaml
  - tasks/EDGE-CASES.md
allow_protected: []
verify:
  - pnpm install --frozen-lockfile=false
  - pnpm -F @moneta/demo exec vitest run test/wire.test.ts --passWithNoTests=false
  - pnpm -F @moneta/demo test
  - pnpm -F @moneta/demo typecheck
  - pnpm -F @moneta/demo build
max_diff_lines: 560
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/DEMO-02-demo-wire-protocol
attempts: 1
---

## Goal

The browser demo (DEMO-01) shows the real Phase 2b contracts without waiting for the server: its
simulated server stores and serves records as v1 wire JSON (`@moneta/protocol`), the clients
validate payloads with the v2 schemas (`@moneta/schema`), and the server panel shows the exact
JSON a Moneta server would see. A new attack — a malformed entry in a pull page — shows that one
bad entry is rejected while the rest of the wallet still reads (INVARIANT #27). The human asked for
a runnable demo as early as possible (2026-12-18).

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #2, #3, #6, #7, #17, #27
- `tasks/DEMO-01-browser-e2ee-demo.md` (scope, banner, decisions) and `apps/demo/README.md`
- `apps/demo/src/flow.ts`, `apps/demo/src/main.ts`, `apps/demo/test/flow.test.ts`
- `packages/protocol/src/sync.ts`, `codec.ts` (P2b-10); `packages/schema/src/payload.ts`,
  `record.ts` (P2b-06, P2b-08)
- `docs/sync-protocol.md` § Record entries, § Push (P2b-04)

## Requirements

1. `apps/demo` depends on `@moneta/protocol` and `@moneta/schema` (workspace).
2. `DemoServer` keeps its public methods and signatures (so `test/flow.test.ts` passes
   **unchanged**; the gate forbids editing it) but stores what it receives as wire JSON: `push`
   encodes with `encodePushRecord`, round-trips through a JSON string and `PushRequest`, and
   assigns `seq` / `updatedAt`; reading builds a JSON pull page, then each client runs
   `parsePullEntry` → `decodeRecord` → `verifyRecord`.
3. Transactions are `TransactionPayload` v2 (`kind`, integer `amount`, `currency`, `occurredAt`
   in ms, `note`), parsed with `@moneta/schema` after decryption, replacing the local
   `transactionSchema`; `inner` is parsed with `RecordInner`. Rejection codes stay as in DEMO-01.
4. Server panel: shows each stored entry's wire JSON (byte fields shortened) instead of the
   hand-picked columns; still never a decrypted value.
5. New attack button and `DemoServer` method: inject a malformed entry into the next pull page
   (e.g. a row with an unknown key). Bob's view shows a `malformed` rejection and every honest
   record still reads.
6. README: what changed and that the JSON shown is the v1 wire format. Edge cases found go into
   `tasks/EDGE-CASES.md`.

## Acceptance criteria

- [x] `test/wire.test.ts`: the stored entries parse as `Envelope`; a pushed record read back
      through the wire verifies; the malformed-entry attack yields one `malformed` rejection and
      the honest balance; a payload with a float amount or without `kind` is `bad_payload`;
      failure paths of every new exported function
- [x] `test/flow.test.ts` passes unchanged
- [x] `pnpm -F @moneta/demo build` passes; the orchestrator opens the build in the browser pane
      and the new attack and the JSON panel work
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/DEMO-02-demo-wire-protocol.md` passes

## Out of scope

- A real server, keyring transitions (still the one-epoch demo), persistence, styling.

## Open questions

The work is complete; only `max_diff_lines: 380` fails (499 counted lines, 158 of them
`test/wire.test.ts`).

- (A) Raise `max_diff_lines` to 540 and review as one ticket.
- (B) Split: DEMO-02 keeps the wire storage, payload v2 and their tests; a new ticket takes the
  malformed-entry attack and the JSON panel.

## Log

### 2026-12-22 — Claude Opus 5.5 — Planner

Created as the early demo step of Phase 2b, right after its dependencies (P2b-08 payloads,
P2b-10 wire DTOs).

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Implemented all requirements; blocked on diff size only (Open questions). Readings:

- The malformed entry is served with every pull page until "Restore honest server", not once:
  the two clients pull in turn, so a one-shot entry would never reach Bob.
- A malformed rejection carries no `seq` / `recordId` (both are now optional on `Rejection`).
- `push(envelope)` keeps its signature, so it always sends `deleted: false`.
- The demo still refuses currencies outside DEMO-03's four and notes over 200 characters on write;
  a reader accepts the schema's note length. An edit keeps `occurredAt`.
- Removing the `PushRequest` parse fails no test: `encodePushRecord` already validates the one
  record the demo pushes.

The built app was loaded from a static server: the malformed attack, JSON panel and restore worked.
EC-34 is fixed, EC-209 added.

### 2026-12-22 — Claude Opus 5.6 — Planner (small decision)

Size question → A: `max_diff_lines: 560`. EC-209 is renumbered EC-209, develop already uses 206 to 208.
