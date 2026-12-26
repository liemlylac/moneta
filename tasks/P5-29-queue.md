---
id: P5-29
title: Persist signed writes with counters and offline intent
phase: 5
status: blocked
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
max_diff_lines: 600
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
9. `seen` lists only non-revoked devices of users who are members in the applied state (crypto-spec § Integrity rule 4),
   except in a closing checkpoint (requirement 11).
10. Accept a prebuilt keyring batch from `keyring-writer` and persist all of it and its counters atomically; `buildTransition` advances the chain.
11. The queue owns the closing checkpoint (crypto-spec § Integrity rule 6). While one is due, `enqueueSigned` first commits it, or
    refuses every other write with its own error code. No caller can pass or change `seen`.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Concurrent writes chain exactly once.
- [ ] Crash and retry never reuse an exposed counter.
- [ ] Test bad local signatures, offline visibility after commit, attempted overwrite, lost counters, deletion and a failed atomic batch.
- [ ] A removed user's device and a revoked device are absent from `seen`.
- [ ] After a removal the first write is the closing checkpoint: a fresh `record_id`, the removed user's devices in `seen`, not in
      `floors`. A restart between the transition and the checkpoint keeps the barrier.
- [ ] A device that holds no higher `dev_seq` than every held closing checkpoint, and did not write the transition, writes none.
- [ ] A crash while persisting a transition batch leaves none of it and no advanced counter.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-29-queue.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Decisions

**Closing checkpoint: (A), owned by the queue (2026-12-26, approved by the human).** Whether one is due is computed inside the
per-space lock, from the applied history and the held copies of the same mirror revision, so it survives a restart and needs no
flag. `seen` takes the removed users' devices at the highest `dev_seq` held as verified evidence. A device that was already
revoked before the removing transition stays out, because rule 6 says "still lists" and rule 4 had dropped it. A redo (P5-33) keeps
the original removed devices. P5-30 owns only the ordinary checkpoint and its daily cadence.

**Counter initialization: (A), fail closed (2026-12-26, orchestrator).** The queue signs only when `SpaceData.counters` has
a row for the device in that space. A row `{ devSeq: 0, prevHash: 32 zero bytes }` is the explicit "never written here"
marker; the first write then takes `dev_seq` 1. With no row, or a malformed one, `enqueueSigned` persists nothing and
returns its own error code, distinct from a permission refusal, meaning "this device cannot write here: provision the
counter or register a new device". The queue never creates that row, and never infers one from an empty mirror, a pull or
any server history. Who writes the marker, and on what evidence, is requirement 12 of P5-58; tests here write it directly.

## Questions (previous questions decided, see Decisions)

How does the writer establish that a missing counter is a genuine first write for this device and
space? `crypto-spec.md` § Integrity rule 8 requires a new device after counter loss, and rule 3
forbids reuse of a device sequence. `LocalStore.read` returns the same empty counter map for a
space never written by the device and one whose local counter state was lost. Even a verified
pull cannot establish absence of prior writes (INVARIANT #27). A server may withhold them, or
an earlier signed write may still have been offline when local storage was lost.

- (A) Require explicit counter provisioning. Rule text: “A session provisions a zero counter for
  a device and space only when trusted local lifecycle state proves the pair has never signed a
  committed write. The queue requires a present counter, including for the first write. A missing
  or inconsistent counter for an already provisioned pair requires registering a new device.
  Provisioning and detection of missing lifecycle state are responsibilities of the session and
  key/storage lifecycle, and may never rely on server history.” This needs a provisioning contract
  in the session/storage tickets; the queue can enforce presence without changing its store port.
- (B) Bind the signing identity to the counter-store lifecycle. Rule text: “A device identity may
  sign only while the local queue/counter store is known to be continuous with the store created
  for that signing identity. An absent per-space counter initializes to zero only within that
  continuous store. Any wiped, restored, missing or inconsistent counter-store state invalidates
  the signing identity and requires a new device before signing.” This requires a specified
  continuity check in the platform storage and session contracts, including partial counter loss,
  before the queue can accept implicit initialization.

Both choices preserve atomic queue/counter commits. A decision is needed on which component
provides the trusted first-write/continuity evidence and the exact queue contract for its absence.

### Closing checkpoint exception and write barrier

Requirement 9 and its acceptance criterion prescribe a member-only `seen` filter. The crypto
specification also requires a closing checkpoint with the removed users' devices in `seen`
(`docs/crypto-spec.md` lines 410–415 and 440–455), before any other write after applying a
removal. P2b-05a's T3 decision confirms that rule, including a fresh ID and retention of the
removed devices on redo. P5-30 currently specifies one checkpoint ID per device and space,
with the ordinary member filter, and has no closing-checkpoint contract.

Example: a writer holds device B's sequence 8, applies a transition removing B's user, and
then writes an offline transaction. Filtering every queued copy to current members would omit
B from the closing checkpoint and ordinary record alike. A client missing sequence 8 could
lose the promised tail-gap evidence. Permitting callers to add arbitrary entries to `seen`
would allow unverified accounting claims (INVARIANT #27). The barrier also has to survive a
restart between applying the transition and committing the checkpoint.

- (A) Queue-owned exception and barrier. Rule text: “For ordinary writes, `enqueueSigned`
  derives `seen` from authenticated evidence for non-revoked devices of current members.
  Before allowing any other write after a removal, it checks the committed applied transition
  and held closing checkpoints under the same space lock and revision. If rule 6 requires a
  closing checkpoint, it first commits a fresh signed checkpoint containing the required
  removed-device counters from verified evidence, with ordinary member-filtered `floors`.
  A redo retains the original removed-device accounting. No caller-supplied `seen` override
  is accepted.” Extend P5-29's scope and acceptance to cover this exception and coordinate
  the checkpoint cadence and redo contract with P5-30 and P5-33.
- (B) Checkpoint-owned exception with queue enforcement. Rule text: “P5-30 derives a closing
  checkpoint intent from verified applied history and held device evidence, including the
  removal transition and any retained prior closing checkpoint. The queue accepts that
  specialized intent only after validating its basis against its current locked snapshot.
  Every other enqueue is refused while a required closing checkpoint is outstanding. The
  queue atomically commits the checkpoint and counters, and restart reconstructs the barrier
  from committed applied history and signed copies. Redo preserves the removed-device
  accounting; ordinary `seen` and all `floors` remain member-filtered.” Revise both tickets
  to define that intent and barrier, with P5-30 owning the checkpoint policy.

For either option, specify whether the general non-revocation filter also excludes a removed
user's already-revoked devices from the closing checkpoint; rule 6 explicitly calls for the
removed users' devices and rule 4's ordinary predicate excludes revoked devices. This affects
signed integrity evidence and must be settled before implementing the exception.

### Open: revocation ordering for the closing checkpoint

The approved decision and P5-89 requirement 3 exclude a device revoked **before** the removing
transition. The queue must reconstruct this predicate even after restart. Consider two histories
with the same held copies and cutoffs: a device's last valid write is at sequence 8, then either
its revocation becomes known before the removing transition is applied, or the removal is applied
first and the revocation becomes known before the closing checkpoint is enqueued. The persisted
space and current author contexts can be identical. `SpaceData.appliedHeads` stores only the
head; `AppliedEpoch` carries membership and keys but no revocation snapshot; `RevocationIndex`
merges current cutoffs and drops `revokedAt`. Even the original signed revocation timestamp
cannot establish ordering (crypto-spec § Device revocation: informational only).
The transition author's `seen` cannot establish which revocations another device had verified,
and an omitted device is not evidence of revocation (INVARIANT #27).

- (A) Use current verified revocations. Rule text: “When a device first signs a closing checkpoint,
  it includes the removed users' devices for which it holds verified evidence, excluding devices
  revoked in its currently verified index. A redo retains the original removed-device accounting.”
  This is reconstructible with existing ports, but a revocation learned after removal can suppress
  closing tail evidence. Amend the decision and P5-89 accordingly.
- (B) Use a durable local application snapshot. Rule text: “At the commit that applies a removal,
  retain the verified revocation state for the removed users' devices, bound to the applied head.
  The queue excludes devices known revoked in that snapshot, and retains the other removed-device
  accounting at the highest verified held sequence. A redo retains its original removed devices.”
  Revocation ordering means locally verified knowledge at application, never wall-clock order.
  This requires a preceding change to the apply/store contracts and adapters, outside P5-29's
  allowed paths. Define the snapshot lifecycle, including resync and restart.

Recommend (B) to preserve the approved closing-checkpoint semantics across a crash. A later
revocation should not silently erase the tail accounting obligation of an already applied removal.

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

### 2026-12-26 — Executor

Blocked before implementation on the counter initialization/loss distinction above. Read
`AGENTS.md`, `docs/ai-workflow.md` (Session protocol), `tasks/README.md`, `ROADMAP.md` (§ Phase 5),
`docs/sync-protocol.md` (Push, Push result, Errors, Client storage, The offline queue),
`docs/crypto-spec.md` (Records, Record kinds, Integrity against a withholding server, Keys at rest
on the client), both package entry points, and the contracts and Logs of P5-14, P5-23, P5-24 and
P5-26. Also examined `local-store.ts`, `memory-store.ts`, `sqlite-mirror.ts`, `mirror-ddl.ts`,
`apply-records.ts`, `write-permission.ts`, `payload.ts`, `keyring-writer.ts`, `history.ts` and
`device-keystore.ts`, plus the P5-32, P5-40, P5-58 and P5-84 contracts. Readings:

- The P5-23 replay and decision must use the same held entries; revision comparison in P5-14
  must reject a commit if the mirror changes during signing. P5-24 replays only served copies.
- Rule 4 uses current applied membership and verified revocations for `seen`; rule 8 retains the
  original signed copies through receipt, consistent with P5-32's recorded decision.
- P5-14 supplies durable counters but no lifecycle/provisioning marker. Its monotonic commit guard
  compares existing rows only. Neither the device keystore nor the pickle format provides a
  per-space first-write marker. Starting from zero based on an empty mirror or a pull would risk
  counter reuse; refusing every missing counter would prevent the first write. This is a signing
  chain rule, so no assumption was made. A lifecycle contract needs a planner decision.

No source or test files changed. Gate not attempted because the Session protocol stops on
an unresolved signing-chain rule; attempts remain 0.

### 2026-12-26 — Claude Opus 5.6 — Planner (autonomous decision)

Counter question → (A), see Decisions. A missing counter blocks writing instead of risking a reused `dev_seq` (crypto-spec
§ Integrity rule 8). `checkCommit` already accepts `devSeq` 0 and stops a row from being removed or lowered, so the
store contract does not change. (B) needs a continuity check that no storage ticket provides. Attempts stay 0.

### 2026-12-26 — Executor (resumed after counter decision)

The counter initialization decision is sufficient and remains settled. Read AGENTS.md,
`docs/ai-workflow.md` (Session protocol), `tasks/README.md`, `ROADMAP.md` (§ Phase 5),
`docs/sync-protocol.md` (Push, Push result, Conflicts, Deletion, Errors, The offline queue),
`docs/crypto-spec.md` (Records, Record kinds, Integrity rules 3–8, Genesis, Epoch transitions,
Concurrent transitions), both package entry points, and the contracts and Logs of P5-14,
P5-23, P5-24 and P5-26. Examined `local-store.ts`, `memory-store.ts`, `authorship.ts`,
`chain.ts`, `ordering.ts`, `write-permission.ts`, `apply-records.ts`, `replay.ts`, `payload.ts`,
`projection.ts`, crypto `keyring-writer.ts`, `history.ts`, `integrity.ts`, `records.ts` and
`revocation.ts`. Also read P5-30, P5-32, P5-82 and P5-84 and P2b-05a's T3 decision and
follow-up notes.

Blocked on a separate signed-accounting contract: the closing checkpoint exception and
before-any-write barrier are absent from the queue and checkpoint ticket requirements.
P2b-05a explicitly assigned a writer-helper follow-up, but the current `seenFor` only accepts
a filter and neither P5-29 nor P5-30 defines how the queue admits and enforces the exception.
Options are recorded under Open questions. The implementation cannot meet the unconditional
member-only acceptance criterion and the rule-6 exception for every queued write without
settling the scope and contract. No source or tests changed; gate not attempted under the
Session protocol's rule for unresolved crypto questions. Attempts remain 0.

### 2026-12-26 — Claude Opus 5.6 — Orchestrator (approved by the human)

Decided the closing checkpoint question (A) and added requirement 11. Back to `in-progress`; the code can start.

### 2026-12-26 — Executor (contract check after closing-checkpoint decision)

Read the ticket skill, relevant record/integrity and sync sections, dependency contracts and
exports, and checked the current apply, replay, authorship, revocation and local store types.
The explicit counter marker and queue-owned barrier decisions remain settled. P5-89 requirement 3
also confirms the historical revocation exclusion. The current author context and stored applied
heads do not carry historical revocation knowledge, and the spec forbids trusting revocation
wall-clock ordering. Two histories can therefore require different signed `seen` entries with
identical queue inputs after restart. Added options under the open revocation-ordering question.
Per the skill's signing-contract check, stopped before writing code; no acceptance criteria or gate
attempts changed. Workspace dependencies are present. No checkout, commit or push performed.

### 2026-12-26 — Claude Opus 5.6 — Orchestrator

The human deferred the revocation-ordering question. Stays `blocked`; see `tasks/QUESTIONS.md` § Open. Do not decide or launch before the answer.
