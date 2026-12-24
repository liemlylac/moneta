---
id: P5-21
title: Replay signed transitions and joiner admissions
phase: 5
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-01, P5-08, P5-10, P5-12, P2b-06, P1b-36, P1b-37]
allowed_paths:
  - packages/sync-core/src/sync/replay.ts
  - packages/sync-core/test/replay.test.ts
  - packages/sync-core/test/e2e/replay.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/replay.test.ts && test -s packages/sync-core/test/e2e/replay.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/replay.test.ts test/e2e/replay.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 950
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P5-21-replay
attempts: 0
---

## Goal

Replay signed transitions and joiner admissions.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/crypto-spec.md` § Keyring and epochs, Replay and Concurrent transitions
- `docs/crypto-spec.md` § Genesis and Epoch transitions
- `docs/client-verification.md` § Record pipeline
- `docs/client-verification.md` § Warning catalogue
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-01`, `P5-08`, `P5-10`, `P5-12`, `P2b-06` before starting.

## Requirements

1. Build replaySpace over authenticated ordered evidence and previously pinned applied heads.
2. Use replayKeyring, replayFrom and admitJoiner as applicable, enforce schema and member_list checks, authorized parent state and genesis rules, and load key shares only after verified admission.
3. Return history by epoch, new head pins, held verdicts and attributed warnings.
4. Compare the server member hint after replay for W4 only.
5. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
6. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
7. Recheck strict RecordInner and keyring payload schemas on opened keyring records before publishing any state. Stage replay until W23 holds have been checked by the integrating caller.
8. Pass `floors` to replay and joiner admission from `purgeFloors` over checkpoints that open with the keys of already applied epochs (from non-revoked devices of members), repeating replay while floors grow. Do not use any other checkpoint; P5-85 decides that.
9. Pass the held stubs on top (`stubsOnTop`) as `onTop` to `purgeFloors`, so a floor never passes an active author's stub.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Exercise genesis, linked admission, superseded and skipped changes, pending batch, false member list, non-admin share, late rival and fake genesis.
- [x] Verify W4, W10, W14–W17, W21 and W22 without applying rejected keys.
- [x] A space whose old `dev_seq`s are purged but covered by an openable checkpoint floor applies all transitions with no W5; without the floor it stays pending.
- [x] A checkpoint floor that passes an active member's stub on top is ignored and the transition stays pending.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-21-replay.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.

### 2026-12-22 — Claude — Planner (review round 1)

Finding 7: replay takes purge floors. The wider checkpoint source is the blocked P5-85.

### 2026-12-22 — Claude — Planner (review round 2)

Finding 1: `onTop` goes to `purgeFloors`.

### 2026-12-22 — Executor

Blocked before implementation and gate. Read the Phase 5 roadmap; crypto-spec § Keyring and
epochs, Genesis, Epoch transitions, Roles and leaving, and Replay including Concurrent
transitions; client-verification § Record pipeline and Warning catalogue; spaces § History
visibility; and the dependency contracts and package entry points. Requirements 7–9 put W23
publication in the integrating caller, limit floor inputs to checkpoints under already applied
keys, and require active stubs on top to bound those floors. Neither floor iteration nor the W23
hold resolves the strict-schema decision or the full-history bootstrap above. Acceptance boxes
remain open. No ROADMAP checkbox is listed.

### 2026-12-23 — Claude — Planner (autonomous decision)

Open questions answered, small. Q1: checked `records.ts` `validInner` (accepts any payload with
`deleted: true`), crypto-spec § Records (`null` exactly when deleted) and `keyring-replay.ts`
`withdrawn` (uses the opened inner): fixing `validInner` removes the case for every caller, where A
added a hook and B left it open. Q2: `admitJoiner` does not look at `historyFrom`, so it also judges an
`all` admission; the full replay then checks strictly more than a `from-join` joiner can. B leaves
every fresh `all` joiner pending for ever. Revisit if: P1b-37 shows an existing vector depends on it.

### 2026-12-23 — Claude — Executor

Implemented `replaySpace` in `sync/replay.ts` (not exported from `src/index.ts`) with unit and e2e
tests. Gate run twice: first failed on a test type error (fixed), second only on diff size (Q3), so
no third run was spent. All other gate checks were ok; after it one assertion was added to the unit
test and the two new test files, tsc and lint were re-run.

Spec readings made here, all changeable later:

- Genesis replay runs first. The joiner path runs only when it applies nothing and the user wrote no
  `epoch = 0` record. A creator removed and re-added later stays on the genesis result (not
  published past the removal): no rule names this case.
- Shares are loaded from any epoch of the admitted chain, from an admin of the state at that epoch
  (covers the `all` joiner and a later upgrade). A `from-join` member whose replay from genesis does
  not reach the same admission keeps the `from-join` view.
- A share that does not open is skipped with W10.
- Floors only grow between replay passes. Floor entries are not filtered by current membership
  (old transitions need the floors of users removed since); checkpoint authors and protected stubs
  are. A joiner whose admission itself needs a floor stays pending: no key is applied yet (P5-85).
- W17 is raised beside W10 for every `member_list_mismatch`. W20 is `badgeOnly` when the skipped
  `epoch` record seals to every applied member; the clearing rules stay with the write check (P5-23).
- A strict-schema difference returns `held` with no history, verdicts, warnings or new pins.
- Mutation check: 20 line mutations of `replay.ts`, all killed by the tests.

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision)

Q3, small, process only → A: `max_diff_lines` 700. The source is about 210 lines; the rest is the failure-path
tests the acceptance criteria ask for. Revisit if: the reviewer finds the diff too large.

### 2026-12-23 — Claude Sonnet 5.6 — Reviewer: CHANGES REQUESTED (53c965c)

Blockers: (1) an applied head missing from the entries is silently replaced by a rival; (2) an upgrade share
that never took effect publishes earlier keys to a from-join member (INVARIANT 14); (3) `created` sees only the
genesis `epoch` record. Should-fix: (4) a malformed member hint throws; (5) `held` names nothing; (6) test gaps.

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision)

Small. All of 1–6, 10 and 11 are fixed in this ticket; `max_diff_lines` 950 for the tests.

- **Re-admitted member, the creator included:** a user with epoch 0 data or a pinned head never takes the
  joiner path here. The result ends at their removal and says so. Joining again is EC-272.
- **Floors of removed users' devices:** replay keeps them, because old transitions need them (EC-270).
- **Strict schema against crypto bounds:** hold the space and name the record. Every client uses the same
  schema, so all of them stop at the same point. Aligning the bounds in `packages/crypto` is EC-273.

Revisit if: a held space turns out to be reachable without a modified client.

### 2026-12-23 — Claude Sonnet 5.6 — Executor (fix round 1)

Fixed findings 1–6, 10 and 11. Of 6, the early return is gone: with finding 2 it was equivalent. 20 line
mutations of the new and listed code are killed. `RecordInner` and crypto's inner check accept the same
input today, so only a schema spy reaches that branch.

Readings, all changeable later:

- "A pinned head never takes the joiner path" is met by the pin check: a from-join member needs that path on
  every run, and its result is dropped unless it holds every applied head.
- A broken pin is W16 (another head) or W5 (epoch not reached, after a full resync only).
- A missing own chain is judged in `replay.ts`, as `replayKeyring` does not report it. It opens own records
  with the keys of the joiner chain and `knownKeys` only; `openBundle` is not exported.
- `held` marks each refused record `invalid:bad_payload` under one W10.
- W4 writes a member as `userId:serverName` (the projection drops `@` and spaces), a bad hint as
  `invalid:<index>`.

### 2026-12-23 — Claude Sonnet 5.6 — Reviewer: APPROVE (22fe145)

Round 1 findings 1–6, 10 and 11 are fixed; gate passes. Attack tests found no INVARIANT break. Edge cases:
EC-281 to EC-284. Codex refused this review twice (content filter), so no other vendor has read the code.
