---
id: P5-46
title: Send validated requests with fresh device proofs
phase: 5
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-08, P5-17, P2b-11]
allowed_paths:
  - packages/sync-core/src/client/request.ts
  - packages/sync-core/test/request.test.ts
  - packages/sync-core/test/e2e/request.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/request.test.ts && test -s packages/sync-core/test/e2e/request.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/request.test.ts test/e2e/request.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 1000
roadmap: []
claimed_by: claude-sonnet-5-6
branch: task/P5-46-request
attempts: 1
---

## Goal

Send validated requests with fresh device proofs.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5 and Phase 5′
- `docs/identity-and-auth.md` § DPoP and Devices
- `docs/client-api.md` § Conventions and Auth
- `docs/sync-protocol.md` § The offline queue and Errors
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-08`, `P5-17`, `P2b-11` before starting.

## Requirements

1. Implement an injected HTTP client over Endpoint and ErrorBody.
2. Bind method, normalized URL, nonce and token to fresh createDpopProof calls with the session DeviceKeyStore.
3. Validate inputs and responses with catalogue schemas, strip unknown open fields and keep signed objects closed.
4. Handle nonce challenge and rotating refresh without duplicate concurrent refresh or sending credentials to another origin.
5. Use the published @moneta/protocol registry, Zod schemas and codecs for every wire boundary in scope. Do not define parallel DTOs or new endpoints.
6. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
7. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`, `@moneta/protocol`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Verify proofs with software keys.
- [x] Reject replay, wrong method or origin, malformed envelopes and denied uncertified calls.
- [x] Parallel expired calls share one refresh and propagate failed rotation.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-46-request.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Wire integration waits for the referenced catalogue and shared contracts.

### 2026-12-23 — claude-sonnet-5-6 — Executor (blocked)

`client/request.ts`: `createRequestClient({ apiBase, keys, send, session?, saveSession })` gives `call`
and `adoptSession`. Gate run 1 passed every check and verify command except diff size. 65 line
mutations of the security conditions each failed a test. No further run: size cannot change.

Readings, all changeable:

- `verifyDpopProof` is not at the crypto root: tests check proofs with `verifyEs256`.
- "Proof only" is not in the registry, so `PROOF_ONLY` lists those ids; a test compares it with
  client-api.md. The provisional scope is not gated here: the server denies, the client never retries.
- A nonce challenge is repeated once per send. After `401 unauthorized` only a `GET` is repeated;
  a write surfaces the error and the next call rotates first.
- A refresh ends the session on `401 unauthorized` or an unusable 200. After a transport or other
  error the token is kept and the next call may send it again (offline must not log out); if the
  server had rotated, its reuse detection forces a new login.
- A session needs `cnf.jkt` of this key; one client serves one `userId`. Logout is the caller's
  `adoptSession(null)`.
- The `send` adapter owns network timeouts (none here). Response cap 64 MiB.
- For P5-48: `RequestError` keeps `code` and `retryable`, not the raw reply, so `reconcilePush` cannot
  see a push answer without `seq` (it is `invalid_response`, W12 not raised).

Reviewer: check the refresh and save ordering in `rotate` and `persist`.

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision)

Small, process only → A: `max_diff_lines` 1000. B would drop tests that catch real mutations. Revisit if: the
reviewer finds the diff too large.

### 2026-12-24 — Claude Sonnet 5.6, confirmed by the orchestrator — Reviewer: APPROVE (1a40d09)

Stand-in for Codex, same vendor, allowed by the human for now. Reviewed at 18508a3, then merged with develop. Fresh proof on every attempt, one nonce retry, no redirect followed, only reads repeated after a 401, no token or body in an error. 36 of 40 mutations killed. Follow-ups: EC-329 to EC-332.
