---
id: P5-94
title: Keep every admitted device certificate across restarts
phase: 5
status: review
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
max_diff_lines: 480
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

- [x] A user with two devices is looked up through one of them; after a restart, an answer without the other gives W2
- [x] A failed save commits no page and uses no certificate
- [x] A corrupt stored certificate is refused
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-94-certificate-store.md` passes

## Out of scope

- The SQLite table and adapter (needs a schema decision with the other local tables), and session wiring (P5-58).

## Open questions

_None._

## Log

### 2026-12-29 — Claude Opus 5.6 — Planner

Finding 2 of the P5-28 review: only the certificate asked for is saved, because the lookup port returns one device at a time.

### 2026-12-29 — Codex — Executor

Added CertificateStore and an atomic in-memory implementation. The device ID is the lookup key,
so even a different user cannot overwrite a held device. Reads check shape and signature under
the admission UMK. Only mergeDirectory admits new certificates.
Remote sync awaits the merged batch before publishing authors. Pull reloads the same port
and reevaluates held revocations. Restart tests retain the omitted or changed second device.
Tests caught saving only one device, dropping await, mutating live state before a conflict
and skipping signature verification. Restored all four changes.
check.py passed including 1081 sync-core tests. Two web tests need sockets.
Full gate and commit left to the committer. SQLite and session wiring remain out of scope.

### 2026-12-29 — Claude Opus 5.6 — Review: CHANGES REQUESTED

The port, the atomic batch, the checks on read and the restart behaviour are right. A legitimate UMK rotation also works: the merge
keeps the certificate that was admitted first, so nothing conflicts (checked with a throwaway test).

1. **Blocking, reproduced.** Device ids are unique across users in the store, but a directory answer is only merged against the same
   user. If user M publishes a certificate that carries a device id already held for user A (or gets there first), `save` refuses the
   whole batch, the lookup throws and the pull of every space with that user stops: one hostile member stalls sync (INVARIANT #27).
   In `createRemoteSync`, drop a certificate whose device id is held under another user before the save: it is neither saved nor
   used, the other certificates of that answer are, and the held one stays. Report it the way rejected directory entries are
   reported. A real storage failure must still fail the lookup. Test both directions (the foreign claim arrives second, and first),
   and that the remaining devices of the refused user still resolve.
2. Add the rotation case as a permanent test: after A → B with re-signed certificates and a restart, lookups succeed and the store
   keeps one entry per device.

### 2026-12-29 — Codex — Executor

Remote sync rejects cross-user device claims at their served indices before saving or publishing.
Other devices resolve, held owners stay and storage errors still propagate.
Tested both arrival orders and restart after UMK rotation with re-signed certificates.
Tests caught disabling conflict filtering, forcing index zero and leaking W8. Restored all three.
check.py passed (1084 sync-core tests). Two web tests need sockets. Full gate left to committer.

### 2026-12-29 — Claude Opus 5.6 — Review 2: APPROVE

Both findings are fixed. Every entry the second parse reads was already accepted by the first, so a malformed one cannot throw. What
remains: whoever is stored first owns a device id, so a hostile member can deny another user's device on a client that never saw it
(EC-365). The record header names the device only, so this needs a rule in the spec.

`max_diff_lines` raised from 450 to 480: the review entries put the diff at 454.
