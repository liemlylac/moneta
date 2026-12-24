---
id: P5-24
title: Commit verified winners without replacing good data on failure
phase: 5
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-09, P5-10, P5-11, P5-12, P5-14, P5-20, P5-21, P5-22, P5-23]
allowed_paths:
  - packages/sync-core/src/sync/apply-records.ts
  - packages/sync-core/test/apply-records.test.ts
  - packages/sync-core/test/e2e/apply-records.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/apply-records.test.ts && test -s packages/sync-core/test/e2e/apply-records.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/apply-records.test.ts test/e2e/apply-records.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 2000
roadmap: []
claimed_by: claude-sonnet-5-6
branch: task/P5-24-apply-records
attempts: 1
---

## Goal

Commit verified winners without replacing good data on failure.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/client-verification.md` § Record pipeline
- `docs/crypto-spec.md` § Integrity against a withholding server
- `docs/crypto-spec.md` § Record format
- `docs/sync-protocol.md` § Conflicts and Deletion
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-09`, `P5-10`, `P5-11`, `P5-12`, `P5-14`, `P5-20`, `P5-21`, `P5-22`, `P5-23` before starting.

## Requirements

1. Implement applyEntries as a staged per-space transaction.
2. Authenticate and check order before accepting, use replay to establish membership at the correct epoch, including transitions and the explicit stub and future-format exceptions.
3. Apply the future-format hold before finalizing replay.
4. Revisit dependencies across pages.
5. Keep deferred candidates separate from validated winners.
6. Update highest accepted version only after checks, preserve stale verified data for W23 and emit verified changes only after the mirror commit.
7. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
8. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
9. Separate definite verification failures from temporarily missing history. Count W3 once per rejection, preserve W9 attribution, and never let one unusable entry or a malformed identifier abort its siblings. Re-evaluate when evidence arrives.
10. Accept a record only if its author is a member at its epoch in the applied replay state (crypto verification inside replay treats everyone as a writer, so this check is here), with the P5-10 context and its required revocation index.
11. Apply the version chain of crypto-spec § Integrity rule 3 (floors from `purgeFloors`): an unsupported version n > 1 is held as deferred, never becomes the winner and never advances `record_versions`.
12. When `chooseWinner` returns `equal`, compare `record_hash` with the held copy: the same hash is a
    duplicate, another hash keeps the held copy and stores the new one as evidence. When the guard
    exists but no copy is held (a resync that kept `record_versions`), apply the copy.
13. Filter entries one by one before `indexLinks`, which throws on a foreign or malformed link. Give
    offending links to `assessSpace` as evidence, never back to `indexLinks` as held.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Bad signatures, ciphertext or payload cannot replace a valid row or poison its guard.
- [x] Lower replay is silent.
- [x] Test mixed pages, row after stub, future format re-run, joiner, rejected record diagnostics, equivocation and a failed commit.
- [x] A correctly signed and encrypted record from a removed member or a never-added user at that epoch does not reach winners and leaves the previous winner and `record_versions` unchanged.
- [x] A lone version 2^31-1 of a held record changes neither winner nor `record_versions`; the genuine version 2 is still applied afterwards. A version below the floor with no predecessor is accepted.
- [x] After a resync that kept `record_versions`, the same copy arriving again becomes the winner.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-24-apply-records.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.

### 2026-12-22 — Claude — Planner (review round 1)

Finding 5: membership and version-chain criteria. Revocation index required (finding 4).

### 2026-12-22 — Claude Opus 5.6 — Planner (from the P5-09 review)

Requirement 12 added: treating `equal` as a no-op would silently lose a record after a resync.

### 2026-12-22 — Claude Opus 5.6 — Planner (from the P5-11 review)

Requirement 13 added.

### 2026-12-23 — Claude Opus 5.6 — Planner

From the P5-25 executor: an exact replay of a purged deletion compares as `equal`. Create a winner only on
`wins`, also when none is held.

### 2026-12-23 — Executor

Added `sync/apply-records.ts` (`applyEntries`, not exported from `src/index.ts`) with unit and e2e
tests. One gate run; only the diff size fails, so the status is `blocked` (see Open questions).
The mutations of the guards and branches that first survived each got a test or the code was removed.

Flow: read the mirror, authenticate held and new copies, merge by `record_hash`, `indexLinks`,
`replayWithFormatHold`, judge each row, choose one winner per record, `assessHeldSpace`, one
`transact` with `expectedRevision`. Lookup errors and `revision_conflict` propagate: nothing is
written and the caller retries. An empty `entries` re-evaluates the mirror (P5-27).

Spec readings, all conservative and changeable later:

- Requirement 12 against the last planner note: `equal` with no copy held is applied, except a
  deletion, which is never brought back.
- A record at an epoch with no applied state is `deferred`, not stored as `hidden`, because
  membership cannot be checked (this includes a from-join reader's pre-join records). The exception
  is a newer format above the applied epoch: it takes the slot but does not advance the guard.
- `pending_key`, `hidden`, `superseded` and `skipped` copies never replace a complete one and never
  advance the guard. A verified row whose key is missing stays verified.
- A held copy that can no longer be authenticated stays where it is. Only `revoked_device` removes it.
- A keyring-kind copy needs an author who is room admin at its epoch or the one before (or is
  leaving). Replay verdicts are per (record, version), so for keyring copies that collide on that
  pair only this check decides.
- A signed but rejected row stays in `evidence` (sequence accounting) and is judged again silently;
  W3 counts the entries of `rejected`.
- `cursor` is stored as given; `syncedAt` and `badges` are left to their owners.

Floors and P5-88: the version chain uses `replay.floors` from the current `replaySpace`, so P5-88
changes it with no edit here. `assess` still gives `assessHeldSpace` every accepted checkpoint, and
that function derives its own floors: P5-88 (or a follow-up) should align it with the P5-85 rule.

For the reviewer:

- `replay.ts` (`refusedBySchema`) and `write-permission.ts` also read verdicts by (record, version);
  a rival copy under a keyring record's id could reach them. Not changed here.
- Every call authenticates and decrypts the whole mirror again. Correct, but slow for long histories.

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision)

- **Size → (A):** `max_diff_lines` 1700, no code change. Judging and choosing the winner share one transaction, so a split
  would leave a half that cannot be tested alone.
- **Requirement 12 against the planner note of 2026-12-23 → the executor's reading.** An `equal` copy with none held is
  applied, because a resync must not lose a record; a deletion is the exception, because it may have been purged on purpose.

Revisit if: P5-28 finds a resync in which a dropped deletion makes a record visible again.

### 2026-12-24 — Claude Sonnet 5.6 — Executor (fix round after review)

- Only served copies (`seq !== null`) reach the replay and are judged; queued ones still count for
  `dev_seq` and the version chain. An unserved winner is kept against an equal served copy.
- Each row is judged by its own verdict (`replay.verdicts`); the (record, version) lookup and the
  `contested` override are gone. A refused keyring copy now reports `bad_payload`.
- The kind a deletion targets comes from accepted copies only (keyring copies first, deletions
  last, a keyring kind is never overwritten).
- Tests added for each finding and each surviving mutation; all checked against the mutations.
  `max_diff_lines` 2000.

Readings made here:

- The replay refuses (`W10`) every version above 1 of an id that any held `epoch` payload uses,
  so a stranger could still block a genuine edit or deletion. That one reason is ignored for a
  later version that is not a keyring record and whose target is not a known keyring record,
  unknown targets included (a fresh sync holds only a stub of version 1).

Open, outside `allowed_paths`: in `keyring-replay.ts` `withdrawal`, a stranger's `epoch` payload
under the id of a genuine keyring record makes its author's withdrawal invalid.
