---
id: P2b-14
title: Protocol DTOs for the realtime socket and the push gateway; complete the endpoint list
phase: 2b
status: done
size: M
risk: medium
tier: B
human_review: optional
depends_on: [P2b-05c, P2b-13]
allowed_paths:
  - packages/protocol/src/realtime.ts
  - packages/protocol/src/push-gateway.ts
  - packages/protocol/src/endpoints.ts
  - packages/protocol/src/index.ts
  - packages/protocol/test/realtime-push.test.ts
  - packages/protocol/test/catalogue.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/protocol --fail-if-no-match exec vitest run test/realtime-push.test.ts test/catalogue.test.ts --passWithNoTests=false
  - pnpm -F @moneta/protocol --fail-if-no-match test
  - pnpm -F @moneta/protocol --fail-if-no-match typecheck
max_diff_lines: 330
roadmap:
  - packages/protocol Zod DTOs for every client↔server endpoint + discovery document + capabilities, shared by apps/api and clients, versioned v1
claimed_by: Claude Sonnet 5.6
branch: task/P2b-14-protocol-realtime-push-dtos
attempts: 0
---

## Goal

The realtime ticket, every socket message (both directions) and the pusher notify API have Zod
DTOs, and a catalogue test proves every endpoint of `docs/client-api.md` under `API_PREFIX` is
in `ENDPOINTS`. This completes `packages/protocol` v1 (ROADMAP Phase 2b item 4).

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #20, #21, #23, #24; Code conventions
- `docs/client-api.md` § Realtime, § Push gateway, and every section's endpoint list (P2b-05b,
  P2b-05c)
- `docs/sync-protocol.md` § Realtime, § Errors, § Response bodies; `docs/server.md` § Push gateway
- `docs/spaces.md` § Presence (states), § Typing and composing (ephemeral wire)
- `packages/protocol/src/*` (P2b-10 … P2b-13 patterns)

## Requirements

1. `src/realtime.ts`: the ticket endpoint and two discriminated unions, server → client and
   client → server socket messages, per client-api.md § Realtime.
2. `src/push-gateway.ts`: notify request / response of `/_moneta/push/v1/notify` (not under
   `API_PREFIX`, not in `ENDPOINTS`; exported as its own descriptor for P2b-15).
3. `test/catalogue.test.ts`: the full list of endpoint ids of every client-api.md section whose
   path is under `API_PREFIX`, copied from client-api.md, equals the ids in `ENDPOINTS`.
4. Append the ticket endpoint to `ENDPOINTS`; export through `src/index.ts`.

## Acceptance criteria

- [x] Push notify and every push DTO have no `spaceId`, sender or content field (key-set test,
      INVARIANT #20); ephemeral socket messages carry only the fields of sync-protocol
      § Realtime (INVARIANT #21: nothing that implies storage)
- [x] Every client-api.md endpoint under `API_PREFIX` is in `ENDPOINTS` (catalogue test)
- [x] Unit tests with failure paths for every DTO
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P2b-14-protocol-realtime-push-dtos.md` passes
- [x] ROADMAP item "`packages/protocol`: Zod DTOs for every client↔server endpoint + discovery
      document + `capabilities` …" ticked in the same commit

## Out of scope

- The socket server (Phase 3h), presence logic (Phase 7), OpenAPI (P2b-15).

## Open questions

_None._

## Log

### 2026-12-22 — Claude Opus 5.5 — Planner

Split from the discovery / social DTO ticket in review round 1 (F10, F12).

### 2026-12-23 — Claude Opus 5.6 — Planner

From the P2b-05c review: `GET /realtime` (the WebSocket upgrade) is under `API_PREFIX` but has no registry entry.
The catalogue test lists it as the one named exception. P2b-15 must still describe the upgrade in `spec/`.

### 2026-12-23 — Claude Sonnet 5.6 — Executor

Added the realtime and push gateway DTOs and the catalogue test (`GET /realtime` is its named exception). Gate passed; 54 mutations each failed a test. Own readings:

- Ephemeral `ciphertext` is 16 + 256·k bytes (crypto-spec padding, as in `Envelope`); `max_ephemeral_size` stays a server check.
- `RealtimeUpgradeQuery` is exported for the upgrade handler, without a registry entry. `PUSH_NOTIFY` is a plain object, because `Endpoint` needs a worker role.
- `presence.subscribe` accepts an empty list (clears it); its cap is server config. "`rejected` holds only the sent token" is a caller rule.

### 2026-12-23 — Claude Sonnet 5.6 — Reviewer: APPROVE (de15efb)

Gate passes. All 69 endpoints match client-api.md on id, method and path; 39 mutants all failed a test. EC-307.
