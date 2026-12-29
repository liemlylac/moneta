---
id: P5-94
title: Keep every admitted device certificate across restarts
phase: 5
status: in-progress
size: S
risk: high
tier: A
human_review: required
depends_on: [P5-19, P5-28, P5-48]
allowed_paths:
  - packages/sync-core/src/local/certificate-store.ts
  - packages/sync-core/src/client/remote-sync.ts
  - packages/sync-core/src/sync/pull.ts
  - packages/sync-core/test/certificate-store.test.ts
  - packages/sync-core/test/e2e/certificate-store.test.ts
  - packages/sync-core/test/remote-sync.test.ts
  - packages/sync-core/test/pull.test.ts
  - packages/sync-core/test/e2e/remote-sync.test.ts
  - packages/sync-core/test/e2e/pull.test.ts
allow_protected:
  - packages/sync-core/test/remote-sync.test.ts
  - packages/sync-core/test/pull.test.ts
  - packages/sync-core/test/e2e/remote-sync.test.ts
  - packages/sync-core/test/e2e/pull.test.ts
verify:
  - test -s packages/sync-core/test/certificate-store.test.ts && test -s packages/sync-core/test/e2e/certificate-store.test.ts
  - pnpm -F @moneta/sync-core exec vitest run --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 450
roadmap: []
claimed_by: codex
branch: task/P5-94-certificate-store
attempts: 0
---

## Goal

After a restart the client still notices when a server drops or changes a certificate it accepted before (W2), for every device of
every user it has looked up, and old records of those devices still verify.

## Context

- `AGENTS.md` — INVARIANTS #12, #27
- `docs/client-verification.md` W2; `docs/sync-protocol.md` § Client storage
- `packages/sync-core/src/sync/directory.ts` (`AdmittedCert`, `mergeDirectory`), `client/remote-sync.ts`, `sync/pull.ts`
- Logs of `P5-19`, `P5-28` (review 2 and the planner decision), `P5-48`

## Requirements

1. Define the certificate store port (`read`, atomic batch `save`) with an in-memory implementation. Saving the same certificate twice
   changes nothing; a different certificate for a held device is refused and the held one stays. Contents are validated when read.
2. `createRemoteSync` awaits the save of every certificate a directory answer admitted before any of them is used. A failed save
   fails that lookup.
3. `pullLoop` uses the same port and no longer saves single certificates itself.
4. Existing tests change only where the port's shape changes; no assertion is dropped or weakened.

## Acceptance criteria

- [ ] A user with two devices is looked up through one of them; after a restart, an answer without the other gives W2
- [ ] A failed save commits no page and uses no certificate
- [ ] A corrupt stored certificate is refused
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-94-certificate-store.md` passes

## Out of scope

- The SQLite table and adapter (needs a schema decision with the other local tables), and session wiring (P5-58).

## Open questions

_None._

## Log

### 2026-12-29 — Claude Opus 5.6 — Planner

Finding 2 of the P5-28 review: only the certificate asked for is saved, because the lookup port returns one device at a time.
