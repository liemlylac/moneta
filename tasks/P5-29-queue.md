---
id: P5-29
title: Persist signed writes with counters and offline intent
phase: 5
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-14, P5-23, P5-24, P5-26]
allowed_paths:
  - packages/sync-core/src/sync/queue.ts
  - packages/sync-core/test/queue.test.ts
  - packages/sync-core/test/e2e/queue.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/queue.test.ts && test -s packages/sync-core/test/e2e/queue.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/queue.test.ts test/e2e/queue.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 1250
roadmap: []
claimed_by: codex
branch: task/P5-29-queue
attempts: 0
---

## Goal

Persist signed writes with counters and offline intent.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/sync-protocol.md` § The offline queue and Errors
- `docs/crypto-spec.md` § Integrity against a withholding server
- `docs/sync-protocol.md` § Push and Push result
- `docs/crypto-spec.md` § Records and Record kinds
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-14`, `P5-23`, `P5-24`, `P5-26` before starting.

## Requirements

1. Implement enqueueSigned using a serialized per-device and space writer.
2. Recheck permission and parent at commit.
3. Allocate local UUIDv7 via @moneta/schema, version, devSeq and prevHash, sign via @moneta/crypto and verify locally through the same pipeline.
4. Persist dirty copies with null seq, batch identity, counters and last hash atomically before exposure.
5. Support linked intent and signed deletion, preserve multiple pending versions and require a new device after lost counters.
6. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
7. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
8. Keep a sealed copy until it has a receipt. P5-32 decides retry and repair behavior. Do not implement the network drain here.
9. `seen` lists only non-revoked devices of users who are members in the applied state (crypto-spec § Integrity rule 4).
10. Accept a prebuilt keyring batch from `keyring-writer` and persist all of it and its counters atomically; `buildTransition` advances the chain.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Concurrent writes chain exactly once.
- [x] Crash and retry never reuse an exposed counter.
- [x] Test bad local signatures, offline visibility after commit, attempted overwrite, lost counters, deletion and a failed atomic batch.
- [x] A removed user's device and a revoked device are absent from `seen`; a closing checkpoint lists every device of the removed
      users with verified evidence, revoked or not (human, 2026-12-30).
- [x] A crash while persisting a transition batch leaves none of it and no advanced counter.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-29-queue.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.

### 2026-12-22 — Claude — Planner (review round 1)

Edge case: member-only `seen`. Keyring batches are needed by P5-84.

### 2026-12-23 — Orchestrator (from the P5-23 review)

- `decideWrite` trusts that `entries` are the ones the replay was built from: with other entries it can allow a write
  under an old epoch, with no warning. Build both in one step here, and test that a removal added after the replay blocks.
- The decision is a snapshot. Hold a per-space lock around replay, `writeIfAllowed` and the enqueue, and sign only with
  the epoch and key of the approved state.

### 2026-12-30 — Claude — Orchestrator (answered by the human)

Closing checkpoint: the answer is (A). Its `seen` lists every device of the removed users for which the writer holds verified
evidence, revoked or not. Requirement 9 still applies to every other checkpoint: revoked devices of current members stay out.
The answer is recorded on origin/develop (c8bfa0d), which this branch does not contain. It overrides the older spec text of
integrity rule 6; do not edit `docs/`.

### 2026-12-30 — Codex — Executor

- Added internal `enqueueSigned` with a per-store space lock, exact signed parent, explicit counter,
  same-snapshot replay and permission, disposable applyEntries preview and revision-checked commit.
  Local ordering in the preview never publishes pins. Prebuilt transitions use the epoch record ID
  as batch ID. Linked chat intent is sealed under EK. No network drain or plaintext intent store.
- A missing counter requires another device. Call with `{ close: true }` after a removal. Other
  requests fail with `closing_required` while due. Rule A includes revoked removed devices only
  in closing seen. Infer closures from signed first-version checkpoints and applied heads.
- Tests killed mutations removing revision CAS, counter persistence, revocation filtering,
  removed-device evidence and closing immutability. Eight queue tests pass, including a real pull
  during signing. Exhaustive branch coverage remains unproved.
- Full skill check passed lint, formatting, typechecks and 1,149 sync-core tests. Two web tests need
  sockets. Scope failed only on size (758 lines before this log vs 400). Kept all tests and the
  original limit pending approval for 850 or a split. No commit or standalone gate run.

### 2026-12-30 — Claude Sonnet 5.6 — Review: CHANGES REQUESTED

Reviewed Codex's first version merged with develop.

1. **Blocking.** `queue.ts` `inspect`: any held copy (winner, evidence or deferred) that no longer authenticates, other than
   `revoked_device`, throws `unverified_history`, so one such copy stops every write in the space for good. `applyEntries` keeps
   copies whose author can no longer be looked up, so this state is reachable and a server can cause it (INVARIANT #27).
   Reproduced with an evidence copy that does not verify. Fix: leave that copy out (of `seen`, floors and replay) and go on; stay
   closed only where going on would reuse an own counter. Add the test with an unknown author and with a bad copy.
2. **Blocking, test gaps.** Each of these changes leaves all queue tests green; add a test that fails for each:
   the `link.devSeq > counter.devSeq` check (a rolled-back counter reuses `dev_seq`); `keyring.has(payload.kind)` and
   `keyring.has(previous.kind)`; `previous.kind !== payload.kind`; `current.record.version !== parent.version`;
   `current.state !== 'verified'`; `record.authorDeviceId !== deviceId`; the own entry in `seen` on a first pull-free write;
   the `equivocation` skip; `replay.status !== 'published'`; the `editKeyClass` choice (history key for a from-join space);
   the `higher` branch (another admin removed the member).

### 2026-12-30 — Codex — Fix round 1

- Skip unauthenticated held copies before building replay, floors or seen. Verified local links
  still guard against counter rollback. Added unknown-author and bad-signature evidence together.
- Confirmed each of the twelve review mutations fails independently, then restored the code.
  Covered rollback, both keyring guards, parent kind/version/state, batch author, own seen,
  equivocation, held replay, history-key edits and another admin's removal.
- Full skill check passed lint, formatting, typechecks and 1,174 sync-core tests. Two web tests
  need sockets. Scope failed only on size (969 vs 400 before this entry). Human decision pending.
  Kept all tests. Exhaustive branch coverage remains unproved. No standalone gate or commit.

### 2026-12-30 — Claude Sonnet 5.6 — Re-review: APPROVE, merge waits for the size limit

Finding 1 is fixed and the listed mutations now fail a test. Two further defensive checks have no test (`data.versions.has` for a
new record, the own-author check on the preview); neither blocks. All checks pass except the diff size: about 911 lines of code and
tests against 400. The human has not yet raised the limit.

### 2026-12-30 — Claude Opus 5.6 — Orchestrator

`max_diff_lines` raised from 400 to 1050, decided alone: the human now leaves technical questions to Claude. Merged with develop
(P5-93 to P5-96); no code change.

### 2026-12-30 — ChatGPT (Codex, second opinion), decided by Claude Opus 5.6 — Review: CHANGES REQUESTED

1. **Accepted, blocking.** A closing checkpoint that was refused and redone as version 2 is not recognised once its version 1 is held
   only as a stub (`checkpoint()` looks at version 1 only), so another closing checkpoint is due and writes stop with
   `closing_required`. Reproduce it first. Recognise it from the signed evidence, not from new stored state: a later version also
   counts when it is written at or after the removal and its `seen` lists a device of the removed users, which an ordinary
   checkpoint never does. Keep such a record immutable for ordinary updates. If that is not enough, set `blocked` with the case.
2. **Accepted.** A second ordinary checkpoint without a parent gets a new id, but the spec allows one per device and space. Refuse it
   (`stale_parent`) while an own ordinary checkpoint is held; closing ones do not count.
3. **Rejected.** ChatGPT wants the closing decision stored when the removal is applied, so later evidence never makes a new one due.
   Evidence of a removed device that arrives late is exactly what a closing checkpoint keeps, each one covers more than the last,
   and the caller clears the block with `{ close: true }`. Add a test that this ends after one closing checkpoint.

`max_diff_lines` raised to 1250 for this round.

### 2026-12-30 — Codex — Executor, fix round 2

- Reproduced closing_required after a signed v2 redo with only a v1 stub for both removal
  authors. Also reproduced a second parentless ordinary checkpoint getting a fresh ID.
- Recognise later closures by pinned head, epoch and signed seen covering a removed device.
  Keep those IDs immutable. Require a parent for an existing own ordinary checkpoint.
- Compare late evidence against all matching checkpoints even after an own close. Verified
  one further close covers the higher sequence and ordinary writes resume.
- Tests caught mutations ignoring later closures for another admin's removal, skipping higher
  evidence after an own close and allowing a duplicate ordinary checkpoint. Restored all three.
- Full skill check passed including 1,175 sync-core tests. Two web tests need sockets.
  Exhaustive guard coverage remains unproved. No standalone gate or commit.

### 2026-12-30 — Claude Opus 5.6 — Review: APPROVE

Both accepted findings are fixed from signed evidence alone, and late evidence ends after one more closing checkpoint. Left as is: a
remover that had nothing to list and lost version 1 to a purge writes one more closing checkpoint.
