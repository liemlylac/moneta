---
id: P5-33
title: Drain durable batches and limit redos per applied epoch
phase: 5
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-13, P5-18, P5-28, P5-29, P5-31, P5-32, P1b-43]
allowed_paths:
  - packages/sync-core/src/sync/push.ts
  - packages/sync-core/test/push.test.ts
  - packages/sync-core/test/e2e/push.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/push.test.ts && test -s packages/sync-core/test/e2e/push.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/push.test.ts test/e2e/push.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 900
roadmap: []
claimed_by: codex
branch: task/P5-33-push
attempts: 0
---

## Goal

Drain durable batches and limit redos per applied epoch.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/sync-protocol.md` § The offline queue and Errors
- `docs/sync-protocol.md` § Push and Push result
- `docs/crypto-spec.md` § Integrity against a withholding server
- `docs/crypto-spec.md` § Keyring and epochs, Replay and Concurrent transitions
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-13`, `P5-18`, `P5-28`, `P5-29`, `P5-31`, `P5-32` before starting.

## Requirements

1. Implement pushPending over signed queue attempts.
2. Respect batch limits, atomic transitions, exponential backoff, Retry-After and the P5-32 clarification.
3. Pull before redo, use redoAllowed and rewriteTarget, persist history across restart.
4. Perform one normal redo then at most one per new epoch.
5. Discard means signed deletion, refused transitions need v2 withdrawals and authorized redo, W18 waits for a safe key class.
6. Use the published @moneta/protocol registry, Zod schemas and codecs for every wire boundary in scope. Do not define parallel DTOs or new endpoints.
7. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
8. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
9. The redo of a refused closing checkpoint keeps the removed devices of the original in `seen` (crypto-spec § Integrity rule 6, P5-29).
10. A version 2 withdrawal that itself gets `refused_stub` is never redone and never followed by a version 3, also after a new epoch or a
    restart. Keep its receipt, its chain link and W12; it must not block later queued copies.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`, `@moneta/protocol`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Test lost response, stale offline epoch, accepted loser, refused row or stub, unknown_format and repeated refusals across restarts.
- [ ] Verify W12, W18, W22 and chain continuity with no dirty copy lost.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-33-push.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._ (Q1 answered in the Log, 2026-12-30.)

## Log

### 2026-12-22 — Moneta — Planner

Wire integration waits for the referenced catalogue and shared contracts.

### 2026-12-26 — Claude Opus 5.6 — Planner

Requirement 9 from the P5-29 decision approved by the human.

### 2026-12-30 — Codex — Executor

Blocked during contract review on Q1. P5-32 covers all signed deletions. P1b-29 S-1
requires every refused record to get a successor. Neither specifies this exception.
Checked buildWithdrawal, keyring-replay withdrawn/withdrawal and storage copy identity.
No implementation or tests changed. No executable checks or gate run.

### 2026-12-30 — Claude Opus 5.6 — Orchestrator (security decision, both views)

- **Codex (ChatGPT), Q1:** option A. End the redo at a refused version 2 and keep W12. B changes the signed-record rules.
- **Claude:** A for the client. Version 3 stays W10, so no reader has to learn a new form. A alone leaves readers with W5 after an honest
  race (another admin rotates before the withdrawal arrives), so the server rule needs a look as well. That is separate: the client
  behaves the same either way.
- **Decided:** A, as requirement 10. The server side gets its own spec ticket. `max_diff_lines` raised from 480 to 900: P5-29 showed that
  tests for these paths take more than half of the diff.

### 2027-01-01 — Codex — Executor

- Kept the supplied push implementation and added unit/e2e coverage for bounded batching, malformed and oversized copies, durable
  retry delays, `Retry-After`, atomic transition results, pull-before-redo, per-epoch redo history, signed discard, transition
  withdrawals, terminal refused withdrawals, and revoked-device delivery.
- Read the offline queue, Push and push-result contracts; crypto-spec integrity rules 1–8, closing checkpoints, concurrent transitions,
  keyring withdrawals, and P1b-43 `rewriteTarget` / `redoAllowed`. Applied Q1 option A: a refused version-2 withdrawal stays terminal
  with W12; no version 3 is created.
- The e2e peer uses real signed records and queue/apply steps. Removed an invalid same-device epoch-advance fixture: it lacked verified
  chain evidence in the pull snapshot. The signed-discard case therefore checks the applied epoch (0); a newer-epoch stale-copy e2e
  case remains uncovered.
- `python3 .agents/skills/moneta-ticket/scripts/check.py tasks/P5-33-push.md` passed: 1,183 sync-core tests plus scope, lint, format,
  typecheck and verify. Two web tests require sockets and were excluded by the checker. The ticket gate was not run.
- No crypto, signing, or verification rule remains open. Commit left to the human.
