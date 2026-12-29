---
id: P5-27
title: Reverify the mirror and rebuild disposable views
phase: 5
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-24, P5-26, P5-90, P5-91]
allowed_paths:
  - packages/sync-core/src/sync/rebuild.ts
  - packages/sync-core/test/rebuild.test.ts
  - packages/sync-core/test/e2e/rebuild.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/rebuild.test.ts && test -s packages/sync-core/test/e2e/rebuild.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/rebuild.test.ts test/e2e/rebuild.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 560
roadmap: []
claimed_by: codex
branch: task/P5-27-rebuild
attempts: 0
---

## Goal

Reverify the mirror and rebuild disposable views.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/sync-protocol.md` § Client storage
- `docs/client-verification.md` § Record pipeline
- `docs/crypto-spec.md` § Record format
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-24`, `P5-26` before starting.

## Requirements

1. Implement rebuildDerived(spaceId) through the original verifier using stored signed evidence, without a network dependency.
2. Re-run on key arrival, schema or format upgrade and drift.
3. Reconstruct membership, pending and stale states.
4. Stage and swap only the requested space.
5. Detect a concurrent mirror change before publishing and prevent stale results after failure.
6. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
7. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Drop the views and compare replay with live application including tampered bytes, signed deletion, future-format and key arrival.
- [x] Simulate a concurrent commit and verify the other space remains visible.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-27-rebuild.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Questions (all decided, see Decisions)

**Full verification output and stale-copy provenance.** `applyEntries` only returns changes
(`changesOf` suppresses unchanged winners). Its internal `decide` judges evidence, but `settle`
rejects older copies against `record_versions`; its public result cannot distinguish a verified
older payload from one that failed membership, ordering or deletion-target checks. P5-26 requires
restoring the prior verified copy from evidence. `Evidence` also lacks the original display-time
hint and an indication that a copy was ever projected. For example, a verified v1 followed by an
unreadable v2 leaves v1 visible, whereas a client receiving v2 first and v1 later never projects
v1. Both mirrors can hold the same winner, guard and signed evidence. Simply decrypting v1 or
clearing the rollback guard for replay is insufficient under INVARIANTS #9 and #27.

- (A) Rule: "The original verifier exposes a committed full projection snapshot, including
  reverified current winners and the last previously projected copy for each unreadable winner.
  The mirror persists the signed identity and display hints of that prior copy; deletion and
  hidden winners clear it. Rebuild rechecks that copy with the same membership, ordering and
  payload checks, without lowering rollback guards." Expand scope to the verifier and mirror
  contracts, adapters and projection, or introduce a prerequisite ticket.
- (B) Rule: "Live projection and rebuild both derive stale rows deterministically from the
  original verifier's per-copy judgments of all signed evidence. A lower readable copy may
  contribute only while the winner is unreadable, and a verified deletion or hidden winner
  prevents resurrection. The verifier exports these judgments and evidence retains display hints.
  Rollback guards never decrease." Expand scope to update both live projection and the verifier;
  this changes live semantics for lower copies arriving after an unreadable winner.

**Publication coordination.** `LocalStore.transact` accepts only synchronous callbacks and
`DerivedStore.replaceSpace` is asynchronous. `createProjector` has a private per-space queue.
A revision read before an asynchronous replace cannot prevent a mirror commit or another
projection during the replacement. A later read and invalidation may briefly expose stale data
or invalidate a newer projection. The ports do not specify a common serialization mechanism.

- (A) Rule: "All publishes, invalidations and rebuilds for a space use one shared coordinator;
  publishing is conditional on the verified mirror revision, and reads reject views whose
  revision is no longer current." Extend the projection and integration contracts.
- (B) Rule: "The storage adapter provides a conditional atomic per-space view swap at the
  expected mirror revision. A conflict leaves the view unavailable until a successful rebuild."
  Extend the storage ports and adapters to make the conditional publication atomic.

## Decisions

**Stale copies and publication: (B) for both (2026-12-26, approved by the human).**

- A stale row is derived from the signed evidence, never from what was shown before: the same evidence gives the same view in any
  arrival order. P5-90 makes the verifier return its judgment of every held copy; P5-91 applies the stale rule and makes the view
  swap conditional on the revision.
- `rebuildDerived` uses those two. It writes no verifier or storage code of its own, and a refused swap is retried from a fresh
  mirror read, a bounded number of times; after that the view stays unavailable.

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.

### 2026-12-26 — Executor

Blocked before implementation on the two contract questions above. Read AGENTS.md,
ROADMAP Phase 5, docs/ai-workflow.md Session protocol, tasks/README.md,
docs/sync-protocol.md Client storage, docs/client-verification.md Record pipeline,
docs/crypto-spec.md Record format, both package index files and the P5-24/P5-26 contracts
and Logs. Client storage requires verification before layer 2 and the last trusted linked-chat
copy surviving rebuild. Record format requires W23 stale rows and re-running future formats
without a pull. The pipeline requires the original ordering, membership and payload checks.
Inspected apply-records.ts (collect, decide, settle, retain, changesOf, applyEntries),
projection.ts (entriesOf, stillHolds, createProjector), local-store.ts, memory-store.ts,
sqlite-mirror.ts, authorship.ts, payload.ts, replay.ts and existing apply/projection test cases.
P5-24's empty entries re-evaluates evidence but cannot return a complete verified projection;
P5-26 requires that full result and stale-copy restoration. No implementation or gate attempt
was made because the required contract changes fall outside allowed_paths.

### 2026-12-26 — Claude Opus 5.6 — Orchestrator (approved by the human)

Decided both open questions (B, B). Waits for the prerequisites P5-90 and P5-91, then runs: `todo` with `depends_on` updated.

### 2026-12-29 — Claude Opus 5.6 — Orchestrator (hand-off)

P5-90 and P5-91 are merged. Read their contracts and Logs first. The rebuild compares each `judged` entry with the winner and the
guard that the mirror committed, and passes `judged` to the projector; a mismatch is drift and never publishes.

### 2026-12-29 — Codex — Executor

- Added internal createRebuilder. Call rebuildDerived(spaceId) on key arrival, reader upgrades
  or drift. Each attempt refreshes context and uses empty-page applyEntries without a cursor.
- Rebuild membership from the replay tip and stage entriesOf and marksOf for one space.
  Check committed winners and guards. Purged ids without winners cannot project.
- Three attempts total on conflicts. Check revision before and after replaceSpace.
  Use readCurrentView during concurrent commits. Terminal failures invalidate the space.
- Live vs dropped views covered signed deletion, tampering and W23. A missing key then
  its arrival cleared the gap offline. Concurrent writes left the other space visible.
- Mutations caught and restored: allow higher copy, omit guard equality, skip pre-swap
  revision check, shorten retry bound.
- check.py passed, including 1006 sync-core tests. All 13 targeted tests passed separately.
  Two web tests need sockets. Full gate and commit left to the integrator.

### 2026-12-29 — Claude Opus 5.6 — Review: CHANGES REQUESTED

The staging, revision checks, bounded retries and per-space isolation are right.

1. **Blocking, reproduced.** An own write the server has not served yet (`winners` entry `verified`, `seq: null`, `dirty`) disappears
   from the view on rebuild. `applyEntries` judges served copies only, so `judged` has no copy of it, `checkCopies` skips it and
   `entriesOf` drops it without a mark. Live projection shows it. Read each such winner in the rebuild through the existing
   `authenticateEntry` (held lookup, no fetch) and `readPayload` with the keys of the replay, and pass the verified ones to
   `entriesOf` as `changes`. No new verification rule, no plaintext from the old view. A signed deletion that is not sent yet must
   stay deleted. Test: an unsent new record, an unsent edit over a served version, an unsent deletion.
2. **Blocking.** A `verified` winner that has no readable copy in this run (certificate or key not available offline, replay not
   published) is also dropped without a mark, so an incomplete view looks complete. Put its id in `pendingGaps`, except for kinds
   the view does not index and for verified deletions. Test one served winner whose key is no longer available, and the
   unpublished replay.

`max_diff_lines` 400 -> 520 for these cases and their tests.

### 2026-12-29 — Codex — Executor (fix round)

- Reauthenticate unserved own winners offline with replay membership and keys. Use null seq
  even after dirty clears on receipt. Never substitute an older served copy.
- Mark unreadable verified winners pending. Readable deletions and non-indexed kinds stay clear.
- Tested new writes, edits, deletions, tampering, missing keys and unpublished replay.
  Removing own reads, gap marking or verified deletion handling each failed tests, then restored.
- Shared fixtures to meet the diff limit. Full gate and commit left to the integrator.

### 2026-12-29 — Claude Opus 5.6 — Review 2: APPROVE

Both findings are settled. Unsent own writes are authenticated and read again from the mirror with the replay's keys and membership;
anything `verified` that cannot be read in this run is marked as a gap instead of vanishing. A tampered unsent write never shows, and
an older served copy never replaces an unsent one. Rollback guards, bounded retries and the untouched other space were checked in round 1.
`max_diff_lines` 520 -> 560 for the log.
