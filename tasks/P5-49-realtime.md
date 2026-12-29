---
id: P5-49
title: Use one ticketed socket to schedule catch-up
phase: 5
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-28, P5-46, P2b-14]
allowed_paths:
  - packages/sync-core/src/client/realtime.ts
  - packages/sync-core/test/realtime.test.ts
  - packages/sync-core/test/e2e/realtime.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/realtime.test.ts && test -s packages/sync-core/test/e2e/realtime.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/realtime.test.ts test/e2e/realtime.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 560
roadmap: []
claimed_by: codex
branch: task/P5-49-realtime
attempts: 0
---

## Goal

Use one ticketed socket to schedule catch-up.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5 and Phase 5′
- `docs/sync-protocol.md` § Listing spaces and Realtime
- `docs/identity-and-auth.md` § DPoP and Devices
- `docs/client-api.md` § Realtime
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-28`, `P5-46`, `P2b-14` before starting.

## Requirements

1. Implement a per-device socket coordinator with DPoP ticket acquisition, single use within 30 seconds, pings, revocation and reconnect.
2. Parse the registry frames and treat seq only as a pull hint.
3. Coalesce pulls by space, catch up from last_seq on reconnect and poll during an outage.
4. No ephemeral or presence persistence.
5. Use the published @moneta/protocol registry, Zod schemas and codecs for every wire boundary in scope. Do not define parallel DTOs or new endpoints.
6. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
7. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`, `@moneta/protocol`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] A fake clock and socket exercise ticket reuse rejection, timeout, duplicate hints, missed updates, fallback polling, reconnect and revocation.
- [x] Frames cannot inject records or advance cursors.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-49-realtime.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Wire integration waits for the referenced catalogue and shared contracts.

### 2026-12-29 — Codex — Executor

Added startRealtime for one certified session. P5-58 supplies ordered spaces and forward pullLoop.
Retry after 5 s with fresh HTTP authorization even after revoked. Poll and heartbeat every 30 s.
Ignore ephemeral and presence frames. Restore subscriptions on open. Reused request and protocol codecs.
Mutations caught ticket reuse, missed pong, omitted catch-up, ignored revocation and late ticket after stop.
Gate left to committer (two web tests require sockets). First scope run over budget, condensed code.

### 2026-12-29 — Claude Opus 5.6 — Review: CHANGES REQUESTED

The design follows the catalogue: hints only start a pull, no cursor or record comes from a frame, tickets are used once.

1. **Reconnect delay.** A fixed 5 s makes every client return at once after a server restart, and repeats for ever after a
   revocation. Double the delay from 5 s to at most 5 min, with random jitter (inject the random source for tests), and reset it
   only after a socket has answered a heartbeat. Polling during the outage stays at 30 s.
2. **Untested rules.** These faults in `realtime.ts` leave all tests green; add a test for each, or remove the code if it cannot
   matter: ticket arriving after the deadline; open, and a frame, from a socket that already ended; a second `open` (it must not
   repeat the catch-up or the subscription); a hint whose space id is not a UUID; a failed pull of a space that is not listed (no
   retry at the heartbeat); a failed space that then succeeds (no more retries); after `stop()`: no poll, no reconnect, no queued
   pull, and the live socket is closed; an API base with credentials or a fragment.

`max_diff_lines` raised to 560 for these tests.

### 2026-12-29 — Codex — Executor (fix round)

Reconnect doubles from 5 s with injected jitter of up to 20%. At the cap, spread retries
over 240–300 s. Only a pong while awaiting a heartbeat resets the delay. Polling stays at 30 s.
Added coverage for expiry before timers run, stale events, duplicate opens, invalid IDs and
bases, failure retry eligibility and cleanup, and stop during catch-up or a pending reconnect.
Five mutations each failed a test: accepting stale frames, resetting on unsolicited pong,
accepting expired tickets, retaining successful retries and keeping queued pulls on stop.
Gate left to committer. No commit in this worktree.

### 2026-12-29 — Claude Opus 5.6 — Review 2: APPROVE

Both findings are fixed and the listed faults are caught. I removed the UUID check in `schedule`: `ServerMessage` already refuses
such a frame, and a test covers it. P5-58: a hint for a space that is not listed means the space list must be refreshed; stop the
old session's coordinator before starting another.
