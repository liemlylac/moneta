---
id: P5-86
title: Define the user-scoped durable trust store
phase: 5
status: blocked
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-01, P5-08]
allowed_paths:
  - packages/sync-core/src/local/trust-store.ts
  - packages/sync-core/src/local/trust-conformance.ts
  - packages/sync-core/test/trust-store.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/trust-store.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/trust-store.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P5-86-trust-store
attempts: 1
---

## Goal

One place for trust that outlives a resync and a restart.

## Context

- `docs/client-verification.md` § What the client takes from the server and Warning catalogue
- `docs/crypto-spec.md` § Device revocation and Cross-signing other users
- `AGENTS.md` INVARIANT #17

## Requirements

1. Define `TrustStore`: contact pins, own-key pins, verification evidence, signed revocations and rotations, pinned space kinds, server discovery pins keyed by `server_name`, and obligations (`id` as P5-83 and P5-82 define it, unique; `spaceId`, `trigger`, `action`, `subjectUser?`, `chatSpaceId?`, `observedEpoch`, `attempts`, `batchId`, `done`).
2. Verification evidence is the encrypted personal record copy, re-verified on load: nothing decrypted is persisted.
3. Revocations and rotations are add-only. `pinSpaceKind` is first-write-wins and reports `conflict`. A pin changes only through an explicit call.
4. No per-space clear exists. `wipeUser()` removes everything but the server pins, which hold no user data and protect the next login. `wipe()` removes all (web logout: `sync-protocol.md` § Client storage says logout wipes everything). `forgetServer(serverName)` removes that pin. Done obligations are kept.
5. Supply a memory adapter and a conformance suite in `trust-conformance.ts` that P5-36 and P5-40 run.

- Keep exports internal to sync-core until P5-58 publishes them through `src/index.ts`.
- Validate inputs with Zod; cryptography only through `@moneta/crypto`; no keys, payloads or ciphertext in logs.

## Acceptance criteria

- [x] The conformance suite covers reopen, add-only revocations, kind conflict, mutation of returned byte arrays, atomic obligation update, a server pin surviving reopen and `wipeUser`, gone after `forgetServer` or `wipe`, and empty state after `wipe`.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-86-trust-store.md` passes.

## Out of scope

- Server implementation, UI, new endpoints or record kinds, changes to existing tests, specs or vectors.

## Open questions

The work is complete, but the diff is over `max_diff_lines` (400): about 440 plus this hand-off.
Every other gate check passes. Which way?

- (A) The Planner raises `max_diff_lines` to 500; rerun the gate and set `review`. No code change.
  Rule: the Planner writes `max_diff_lines` (`tasks/README.md`); an executor does not.
- (B) Keep 400 and split: pins, evidence and kinds here; obligations in a new ticket that P5-83
  depends on. Rule: "Small tickets ... hard limit in the ticket's `max_diff_lines`"
  (`docs/ai-workflow.md` Principle 4).

## Log

### 2026-12-22 — Claude — Planner (review round 1)

Finding 3: split from P5-14 to keep both small.

### 2026-12-22 — Claude — Planner (review round 2)

Findings 3 and 4: obligation fields, done markers and server pins.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Added `TrustStore`, `MemoryTrustStore` and `trustStoreConformance`. Stopped on size only: cutting
about 60 more lines would drop validation or tests. Readings, for the reviewer:

- A pin is `{ userId, serverName, umkPub }` with no `verified` flag: that comes from the encrypted
  evidence, re-verified on load. `pin` never replaces; `repin` needs the old UMK.
- `dismissed` is added to the obligation fields: P5-83 rule 10 stores a dismissal apart from `done`.
  `done` and `dismissed` never revert; identity fields cannot be patched.
- `trigger` and `action` are printable tokens, not enums: P5-83 and P5-82 own the values.
- The store checks shape only; callers (P5-19) verify signatures first. An unverified rotation
  would stay, add-only, and `evaluateUmkRotations` blocks on it (W1b).
- A server pin is `serverName`, `serverKey` and `discovery`, the text P5-47 chooses to pin.
- `signed()` returns evidence, revocations and rotations together.
