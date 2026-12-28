---
id: P5-83
title: Derive required new epochs from verified state
phase: 5
status: blocked
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-01, P5-08, P5-19, P5-21, P5-86]
allowed_paths:
  - packages/sync-core/src/sync/obligations.ts
  - packages/sync-core/test/obligations.test.ts
  - packages/sync-core/src/sync/directory.ts
  - packages/sync-core/test/directory-rotations.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/obligations.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/obligations.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 560
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P5-83-rotation-obligations
attempts: 0
---

## Goal

A pure function that lists every transition this client must write or ask for.

## Context

- `docs/crypto-spec.md` § Device revocation, Epoch transitions, Roles and leaving, Concurrent transitions, Other keyring rules
- `docs/sync-protocol.md` § Push (the rotation over a skipped tip)
- Logs of P5-19 and P5-21

## Requirements

1. `deriveObligations(spaceView, directoryEvidence, stored, now)` returns `{ id, spaceId, trigger, action: rotate | remove | role, subjectUser?, role?, actor: self | ask_admin }`, using only verified records, verified signed objects, stored obligations and local times. A non-admin never gets `actor: self`.
2. Leave: a current member's verified leave written since their latest add gives `remove`; the last admin's leave gives nothing until another admin exists.
3. Own `umk_rotation` or compromised revocation: rotate each space where admin, `ask_admin` elsewhere. The same for a member's valid rotation or compromised revocation seen by this client.
4. A retired revocation, own or of another member, seen by this client: rotate where this user is admin, `ask_admin` elsewhere.
5. Chat only: rotate when the applied epoch is older than an injected interval (default 7 days, from local apply time).
6. W4 after a full resync with a tip this client skipped: rotate on top of the applied epoch only when it is the tip's parent or another record at the tip's epoch; otherwise nothing.
7. Own role change left uncovered by the applied transition: `role` with the verified target user and requested role, while still admin; a skipped one never.
8. A `umk_rotation` or compromised trigger is done only when the applied `epoch` record is from the batch (`batchId`) this device built after storing the obligation. A retired trigger records the applied epoch at first sight and is done once an applied transition above it comes from a non-revoked own device. Several triggers of a space merge into one rotation, which satisfies only those stored before it was built.
9. `id` names the event, not the kind of event: `spaceId`, `trigger` and the evidence: a leave: the
   `record_id` of the leave record; a UMK rotation: the new UMK public key; a revocation: the revoked
   `device_id`; periodic: the applied `epoch` record it replaces; W4 and role changes: the `record_id` of
   the tip or role record. A done obligation stays stored with a done marker and the same `id` is never
   derived again; a later event has another `id` and is derived.
10. An `ask_admin` item is done when an applied transition above its `observedEpoch` meets the trigger as
    far as a non-admin can verify it (the leaver is gone). A non-admin cannot see to which UEK another member's bundle is sealed, so such
    an item stays until dismissed; a dismissal is stored apart from the `self` done marker, so a member
    promoted later still derives the rotation.

- Keep exports internal to sync-core until P5-58 publishes them through `src/index.ts`.
- Validate inputs with Zod; cryptography only through `@moneta/crypto`; no keys, payloads or ciphertext in logs.

## Acceptance criteria

- [x] A table test per trigger, each with its negative case (non-admin, not yet due, already satisfied, left then re-added, last admin).
- [x] Another admin's later transition does not satisfy a rotation trigger (it may seal to the old UEK).
- [x] Deriving again with the returned state stored gives no duplicate.
- [x] A batch this device sealed before the trigger was stored, applied afterwards, does not satisfy a `umk_rotation` or compromised trigger.
- [x] A done trigger derived again (restart, full resync) yields nothing.
- [x] After a done obligation each second event derives a new one: the user is re-added and leaves
      again; the same user rotates the UMK again; a second device is revoked as compromised; the next
      periodic interval passes. An `id` without the evidence fails this test.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-83-rotation-obligations.md` passes.

## Out of scope

- Server implementation, UI, new endpoints or record kinds, changes to existing tests, specs or vectors.

## Open questions

### Verification and writer contract (decided, see Decisions)

1. Which held UMK rotations count as an obligation? P5-19 stores any rotation with two valid
   signatures (`directory.ts`, `rotationVerifies` / `addRotation`), including disconnected keys;
   its `DirectoryResult` exposes neither the trusted rotation chain nor admitted event IDs.
   Crypto-spec § Device revocation requires the rotation to be signed by the pinned UMK, and
   INVARIANT #27 requires verified evidence. (A) Expose the trusted rotation events from P5-19
   after its pin/anchor judgement, including prior admitted events after a restart. (B) Have
   P5-83 reconstruct the trust/anchor judgement from the held keys and personal evidence.
   Recommend A: reuse the existing directory decision; its exports are outside `allowed_paths`.
2. What does the role obligation cause the writer to sign? Crypto-spec § Roles and leaving
   requires an uncovered role change to be written again with a new rotation. P5-83 requirement 7
   names a rotation only, and P5-84 uses `buildTransition`, whose `KeyringChange` supports only
   adds and removes. (A) Route the role event to `buildRoleChange` using its verified target and
   requested role, then require coverage of the redo before completion. (B) Change the spec to
   permit a plain rotation and discard the uncovered role intent. Recommend A; clarify the
   P5-83/P5-84 contract and the completion evidence for the replacement role record.
3. How is the applied transition tied to the stored batch after restart? The signed epoch has
   no batch ID; `QueuedCopy.batchId` is local queue metadata, while `AppliedEpoch` and
   `SpaceData.appliedHeads` carry the signed head only. Requirement 8 needs identity that survives
   queue removal and resync. (A) Use the built epoch's record ID as the obligation batch ID.
   (B) Persist a separate mapping from batch ID to the verified epoch record across queue drain.
   Recommend A, subject to P5-84 agreeing to assign the ID before enqueue.

Decided 2026-12-22: option (A). An admin client that sees a `retired` revocation starts the epoch.

<details>
<summary>The question</summary>

Out of this ticket's scope, not blocking: after a `retired` revocation, who starts a new epoch in a space where the revoking user is no admin? crypto-spec says a revocation starts an epoch, but also that for `retired` "the above is enough" and names no writer. This ticket derives nothing there. See `tasks/QUESTIONS.md`.

</details>

## Decisions

**2026-12-26, orchestrator: (A) for all three.**

1. **Which rotations count.** Only those the directory code trusts by its existing pin and anchor judgment. `DirectoryResult` gains an
   additive `trustedRotations`, computed again from the held signed evidence, so earlier ones are there after a restart. A rotation
   with two valid signatures but no link to the pinned UMK never counts. Do not write a second judgment, and do not change an
   existing one; `deriveObligations` gets the list as input.
2. **Uncovered role change.** The action is `role`: crypto-spec § Roles and leaving says it is written again with a new rotation, so
   P5-84 calls `buildRoleChange`. It is done when an applied transition above it gives the target that role, or the target or this
   user's admin role is gone.
3. **`batchId` is the `record_id` of the built `epoch` record.** P5-84 stores it before the enqueue. It is signed, and found again after
   a restart or a resync.

## Log

### 2026-12-22 — Claude — Planner (review round 1)

Finding 2, derivation. The retired case for other admins is an open question and outside this scope.

### 2026-12-22 — Claude — Planner (review round 2)

Finding 2: a batch sealed before the trigger was known cannot satisfy it; done markers are kept.

### 2026-12-22 — Claude Opus 5.6 — Planner (review round 3)

Obligations had no identity, so a done marker could suppress a later event of the same kind for good.

### 2026-12-22 — Claude Opus 5.6 — Planner (plan review round 4)

Edge case from the approving review written into the requirement.

### 2026-12-22 — Claude Opus 5.6 — Planner (autonomous decision)

option (A). Small decision, no analysts; recorded in `tasks/QUESTIONS.md` § Client questions of plan-5.

### 2026-12-26 — Executor (contract check)

Blocked before implementation per moneta-ticket §2. P5-19's held rotations are signature-valid
but not necessarily admitted by the pin/anchor judgement; the result lacks trusted event IDs.
The role-redo writer and durable batch identity contracts also need decisions (above). The pure
function can accept injected local applied time, but the caller must retain it across restarts
(`SpaceData.appliedHeads` has no timestamp; `receivedAt` is receipt time). No source or test
changes, no gate/check run. All acceptance boxes remain open.

### 2026-12-26 — Claude Opus 5.6 — Orchestrator (autonomous decision)

Decided the three open questions, `directory.ts` in scope for one additive field. Back to `in-progress`.

### 2026-12-29 — Claude Sonnet 5.6 — Executor (blocked on diff size)

Done: `deriveObligations` returns `{ items, done }` (each item also has `observedEpoch`, so P5-84 can store it);
`DirectoryResult.trustedRotations` is the held chain into the pinned UMK. Blocked only because the diff is about
760 lines against `max_diff_lines: 560`; no test was dropped. Options: (A) raise the limit to 800 (recommended);
(B) split the work (moving `directory.ts` out saves only about 100 lines).
Readings: ids carry the user before the key or device id (another user may reuse a device id); role ids end in the
role and W4 ids in the tip epoch; a leave of this user is always `ask_admin`; periodic and W4 give a non-admin
nothing; the caller passes replay verdicts, and only `superseded` / `not_covered` role records count; "own device"
in requirement 8 means any non-revoked device of this user.
Tests checked by breaking 11 guards, all caught.
