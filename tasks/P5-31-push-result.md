---
id: P5-31
title: Correlate push results and preserve refused work
phase: 5
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-12, P5-17, P5-14]
allowed_paths:
  - packages/sync-core/src/sync/push-result.ts
  - packages/sync-core/test/push-result.test.ts
  - packages/sync-core/test/e2e/push-result.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/push-result.test.ts && test -s packages/sync-core/test/e2e/push-result.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/push-result.test.ts test/e2e/push-result.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 520
roadmap: []
claimed_by: codex
branch: task/P5-31-push-result
attempts: 0
---

## Goal

Correlate push results and preserve refused work.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/sync-protocol.md` § Push and Push result
- `docs/sync-protocol.md` § The offline queue and Errors
- `docs/crypto-spec.md` § Integrity against a withholding server
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-12`, `P5-17`, `P5-14` before starting.

## Requirements

1. Implement reconcilePush for an immutable attempt and raw reply.
2. Parse PushResult and correlate length, order and IDs before mutation.
3. Apply row, stub, refused_stub and refused to the exact queued copies only.
4. Record W12 for refusal or missing seq, preserve unknown reasons as refused per spec and retry malformed replies unchanged.
5. Keep a receipt separate from actually served evidence.
6. Use the published @moneta/protocol registry, Zod schemas and codecs for every wire boundary in scope. Do not define parallel DTOs or new endpoints.
7. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
8. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`, `@moneta/protocol`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Mixed outcomes, mismatched IDs, short arrays, concurrent newer dirty version, fabricated seq and retryable unknown_format are covered.
- [x] A stored refused stub cannot be resent as the original.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-31-push-result.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Decisions

**Unknown reason on a `refused_stub` → A.** An unknown reason is a generic W12 refusal. A valid
`refused_stub` still records its `seq` as a receipt and stops retransmission of that exact copy.
The receipt never counts as served evidence.

## Log

### 2026-12-22 — Moneta — Planner

Wire integration waits for the referenced catalogue and shared contracts.

### 2026-12-22 — Executor — Blocked

Read Phase 5 in `ROADMAP.md`, Push, Push result, Errors and The offline queue in
`docs/sync-protocol.md`, Integrity rules 2, 3 and 8 in `docs/crypto-spec.md`, and W12 in
`docs/client-verification.md`. Reviewed the crypto and sync-core entry points, the P5-12,
P5-17 and P5-14 contracts and Logs, and the shared protocol schemas. The store already
separates receipts from served evidence, and the warning catalogue covers rejection or
missing seq. The open question changes retransmission of the original signed chain link,
so it needs a spec decision before implementation. Gate attempts remain at zero.

### 2026-12-23 — Claude — Planner (autonomous decision)

Open question answered: A, small. Rule 8 of crypto-spec § Integrity never resends a copy stored as a
stub; B needs an exception to it. The outcome decides retransmission, the reason only the message. A
false claim by the server is no worse than with a known reason: the receipt is no evidence.
Revisit if: a server needs a retryable stub reason.

### 2026-12-23 — Executor

Read ROADMAP Phase 5, sync-protocol Push, Push result, Errors and The offline queue, crypto-spec
Integrity rules 1–8, and client-verification W12. Read the crypto and sync-core entry points and
the P5-12, P5-17 and P5-14 contracts and Logs. Missing seq raises W12 for a correlated pending copy
and leaves the whole attempt unchanged. Receipt seq stays off the winner and out of reader evidence.
Gate checks pass under the sandbox exception for `apps/web/test/web-shell.test.ts` → vite shell →
serves from a loopback origin with no proxy (`listen EPERM` on 127.0.0.1). The CLI suite passed
separately after Turbo stopped early.

### 2026-12-23 — Claude — Reviewer (round 1, e92fca0)

CHANGES REQUESTED, tests only: the exact-copy test passed with the wire comparison removed. Nits: the
missing-`seq` warning filters and the `unknown_format` code check were untested.

### 2026-12-23 — Claude — Orchestrator (fix round 1)

Put the altered copy first in the queue and added the missing cases. No source change. For P5-33: handle
whole-batch errors before `reconcilePush`, and rebuild W12 from stored receipts after a restart.
