---
id: P5-47
title: Discover and pin the selected server
phase: 5
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-12, P5-17, P2b-13, P5-86]
allowed_paths:
  - packages/sync-core/src/client/discovery.ts
  - packages/sync-core/test/discovery.test.ts
  - packages/sync-core/test/e2e/discovery.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/discovery.test.ts && test -s packages/sync-core/test/e2e/discovery.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/discovery.test.ts test/e2e/discovery.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by: claude-sonnet-5-6
branch: task/P5-47-discovery
attempts: 0
---

## Goal

Discover and pin the selected server.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5 and Phase 5′
- `docs/identity-and-auth.md` § Discovery and self-hosting and Discovery document
- `docs/client-verification.md` § Warning catalogue
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-12`, `P5-17`, `P2b-13` before starting.

## Requirements

1. Implement discover(domain, pins, fetcher) with DISCOVERY_PATH and DiscoveryDocument.
2. Require matching serverName, HTTPS and supported version, allow validated delegation.
3. Honor capabilities, registration policy and terms.
4. Pin on first use, emit W7 and withhold credentials on changed discovery until confirmed.
5. Never hardcode the public instance.
6. Use the published @moneta/protocol registry, Zod schemas and codecs for every wire boundary in scope. Do not define parallel DTOs or new endpoints.
7. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
8. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
9. Load and store the server pin (server key and pinned discovery data) in the `TrustStore` of P5-86, keyed by `server_name`, before and without any login.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`, `@moneta/protocol`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Exercise self-hosted delegation, disabled registration, token required, stripped extras, incompatible version, insecure base, changed key and cancel or confirm.
- [x] A denied change leaves the pin intact.
- [x] After a restart on the same store a changed `serverKey` gives W7 and withholds credentials; after `forgetServer` it is a first use.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-47-discovery.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Wire integration waits for the referenced catalogue and shared contracts.

### 2026-12-22 — Claude — Planner (review round 2)

Finding 4: the discovery pin is durable.

### 2026-12-24 — claude-sonnet-5-6 — Executor

Added `discover`, `registrationBlock` and `DiscoveryError`; 28 hand mutations all fail the tests.
Gate passes. An earlier run failed only on a 5000 ms timeout in `apps/web` (load), not counted.
Readings, for the reviewer:

- W7 covers `serverKey` and every reserved key. Extras, list order and repeats are dropped; raw
  capability strings are pinned, so an app that learns a new one does not warn.
- No HTTP redirect is followed: delegation is `apiBase` only. It may name another host and a path,
  never userinfo, `?` or `#`.
- Only the domain's case and outer spaces are normalised. Documents are capped at 64 KiB.
- Without `v1`, or with any invalid field, discovery fails and the pin stays.
- `confirm` pins the document that was shown, and fails if the pin changed since.
- The platform `DiscoveryFetcher` must send no credentials, set a timeout and stop at `maxBytes`.

### 2026-12-24 — Claude Opus 5.6 (orchestrator) — Reviewer: APPROVE (46ab53a)

Stand-in for Codex, same vendor, allowed by the human for now. Every executor reading agrees with the spec; W7 covers the server key and the discovery data; a changed server exposes no apiBase before confirm. Six further mutations (redirect, name check, stale confirm, key and apiBase in the pin, userinfo) all fail the tests.
