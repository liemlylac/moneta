---
id: P1b-40
title: Replace balance adjustments by versioned opening snapshots in schema and history
phase: 1b
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-34, P1b-37]
allowed_paths:
  - packages/schema/src/payload.ts
  - packages/schema/src/index.ts
  - packages/schema/test/payload-signs.test.ts
  - packages/schema/test/payload-v2.test.ts
  - packages/schema/test/snapshot-versions.test.ts
  - packages/schema/test/e2e/wallet-roundtrip.test.ts
  - packages/crypto/src/history.ts
  - packages/crypto/src/index.ts
  - packages/crypto/test/history.test.ts
  - packages/crypto/test/snapshot-versions.test.ts
  - packages/sync-core/src/local/derived-ddl.ts
  - packages/sync-core/src/local/derived-ddl.test.ts
  - packages/sync-core/src/sync/payload.ts
  - packages/crypto/src/kdf.ts
  - packages/sync-core/test/payload.test.ts
  - packages/crypto/test/scenario.test.ts
  - packages/crypto/test/crypto-surface.test.ts
allow_protected:
  - packages/sync-core/test/payload.test.ts
  - packages/crypto/test/scenario.test.ts
  - packages/crypto/test/crypto-surface.test.ts
  - packages/schema/test/payload-signs.test.ts
  - packages/schema/test/payload-v2.test.ts
  - packages/schema/test/e2e/wallet-roundtrip.test.ts
  - packages/crypto/test/history.test.ts
  - packages/sync-core/src/local/derived-ddl.test.ts
verify:
  - test -s packages/crypto/test/snapshot-versions.test.ts && test -s packages/schema/test/snapshot-versions.test.ts
  - pnpm -F @moneta/crypto exec vitest run --passWithNoTests=false
  - pnpm -F @moneta/schema exec vitest run --passWithNoTests=false
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json
max_diff_lines: 2100
roadmap: []
claimed_by: claude-sonnet-5-6
branch: task/P1b-40-versioned-opening-snapshot
attempts: 1
---

## Goal

The payload schemas and `history.ts` follow `docs/spaces.md` § Snapshot selection and cutoff.

## Context

- `AGENTS.md` — INVARIANTS #2, #4, #6, #8, #14, #27
- `docs/spaces.md` § Snapshot selection and cutoff, § Wallet payloads; `docs/crypto-spec.md` § Record kinds
- `packages/crypto/src/history.ts`, `packages/schema/src/payload.ts`, `packages/sync-core/src/local/derived-ddl.ts`
- `tasks/P5-34-snapshot-rules.md` § Decisions

## Requirements

1. `opening_snapshot` names its member and `historyFrom`, holds `cut`, `config` and the balances sealed per
   recipient (HPKE, a new label, a version marker), as the spec writes them. `balance_adjustment` is removed.
2. `history.ts`: `buildEdit` writes only the hidden version; a builder for version 1 and one for later
   versions with the writer's preconditions; acceptance per rules 1, 3 and 5 as pure functions.
3. A reader's result names confirmed and unconfirmed separately from the amounts.
4. No existing encoding or vector changes. Existing tests change only where they cover adjustments or the old
   payload; list each in the Log.

## Acceptance criteria

- [x] The worked examples of the spec subsection pass, in any arrival order
- [x] A later from-join member cannot open an earlier member's balances
- [x] Two concurrent hidden edits, an old-epoch write found late, a note-only edit and a deletion all end confirmed
- [x] A version by a non-admin or a from-join admin is refused
- [x] Unit tests cover every new or changed export, failure paths included
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-40-versioned-opening-snapshot.md` passes

## Out of scope

- When the client writes a version (P5-35), UI.

## Open questions

_None._

## Log

### 2026-12-23 — Claude — Planner

From the P5-34 decision round.

### 2026-12-23 — Claude Opus 5.6 — Planner

From P5-34: a from-join admin is refused for later versions only, because a from-join inviter still signs version 1.
Cover EC-288 with a test (a purged deletion of a listed id must not end confirmed with the old amount); block with
options if the spec text lets it. The new HPKE label `moneta:opening-balance:v2` has no known-answer vector; it
needs its own ticket after this one and before the Phase 1b freeze.

### 2026-12-23 — Orchestrator (from the P5-34 review)

P5-34 now decides: no purge hint for deletions while a from-join member exists; a record whose version 1 is not held is
pre-join (`HK`), so the origin epoch passed to `editKeyClass` must be able to say "unknown"; a readable copy of a listed
id never counts; the sealed balances are padded to 256 bytes. Test each. EC-99 lies on the same path: close it here.
Fix the three `ROADMAP.md` lines that still name balance adjustments, if this ticket may edit that file.

Wording left open by the last P5-34 review, to follow in code and correct in the next spec ticket: a readable copy of a
listed id never replaces _or adds_ a config entry; the version-1 rule does not apply to `checkpoint` (always `EK`).

### 2026-12-23 — Claude Sonnet 5.6 — Executor

Implemented inside `allowed_paths`; blocked on scope (Open questions) and the diff limit. No test was cut.

Changes to the four blocked files (tried in a throwaway worktree: typecheck, lint, format and every test
then pass):

- `sync/payload.ts`: drop the `balance_adjustment` rule. `payload.test.ts`: drop its matrix row and give
  `opening_snapshot` the new fields.
- `crypto-surface.test.ts`: add `buildSnapshotUpdate openBalances purgeHint snapshotContents snapshotCut
snapshotOutdated walletView` to the history surface; rewrite the snapshot lines of the flow test.
- `scenario.test.ts`: the share-with-B case uses the new builders and `openBalances` (the hidden edit is
  not counted until a next version); the recovery case expects `kind` on `tx0v2`.
- `kdf.ts`: add `moneta:opening-balance:v2` to `LABELS` and use `label()` in `history.ts`, which writes
  the same bytes with `text()` today.

Existing tests changed: `history.test.ts` (adjustment and old snapshot cases removed or rewritten),
`payload-v2.test.ts` and `payload-signs.test.ts` (old payload and adjustment cases),
`wallet-roundtrip.test.ts` (new payload), `derived-ddl.test.ts` (`balance_input` lost `kind` and `at`).

Spec readings to check:

- "Rules 1, 3 and 5" read as the P5-34 decisions: eligibility, the member's sum, confirmation.
- Version 1 needs `view.parent` to be the writing device's own `epoch` record.
- Too big: stale config with the ids first, then an empty list. Version 1 is refused instead.
- A held `pending_key` or `newer_format` copy stops `cut`, even below a purge floor.
- The schema accepts only `balanceSealVersion: 2`, so another marker is an invalid record; `openBalances`
  also reports it as unreadable.
- Two readable `wallet_meta` records: the highest record id wins (the spec is silent).
- EC-288 is closed by `purgeHint`: the deletion is kept, so the view is unconfirmed.
- EC-99 is closed: `buildEdit` takes `superseded`, and `originEpoch: undefined` means `HK`.

Follow-ups, all outside this ticket:

- `write-rules.ts` `rewriteTarget` picks the key from the superseded copy's epoch, not version 1's: a
  version > 1 re-write can put a pre-join record under `EK`, and it can pick `HK` for `opening_snapshot`
  or `linked_chat`. Fix it before any re-write path calls it (INVARIANT #14).
- The push path must take the purge hint from `purgeHint`; nothing calls it yet.
- A from-join invite that exceeds the caps must be checked before the transition is built.
- `snapshotContents` is for a full-history writer; a from-join inviter takes `walletView`'s result.
- A hidden deletion accepted just before the admission, outside version 1's `cut`, was pushed with the
  hint set; if no admin repairs within 90 days it is purged and the old amount can show as confirmed.
- `moneta:opening-balance:v2` has no known-answer vector (planner entry above).

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision)

Small, scope only → (A). The five files are callers of what requirements 1 and 2 remove; their edits follow the spec
and change no other assertion. `max_diff_lines` 2100: over half is `snapshot-versions.test.ts`. Rejected: (B), because
spaces.md says there is no `balance_adjustment` record. For the reviewer: `scenario.test.ts` now checks the
from-join member's balance before an admin's next version; the balance after it is checked in `snapshot-versions.test.ts`.
Revisit if: never expected.

### 2026-12-24 — Claude Sonnet 5.6, confirmed by the orchestrator — Reviewer: APPROVE (5fb2c77)

Stand-in for Codex, same vendor, allowed by the human for now. Reviewed at 5a0ca66, then merged with develop. HPKE info and padding match the spec, vectors unchanged, 41 of 42 mutations killed. No path with one winning copy per record ends confirmed with a wrong amount. Follow-ups: EC-323 to EC-327; EC-323 is decided before P5-35.
