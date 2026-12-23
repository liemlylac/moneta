---
id: DEMO-04
title: Demo - Bob writes, clients delete, the server attacks any record
phase: demo
status: done
size: M
risk: medium
tier: B
human_review: optional
depends_on: [DEMO-02, DEMO-03]
allowed_paths:
  - apps/demo/src/*
  - apps/demo/test/actions.test.ts
  - apps/demo/README.md
allow_protected: []
verify:
  - pnpm -F @moneta/demo test
  - pnpm -F @moneta/demo typecheck
  - pnpm -F @moneta/demo build
max_diff_lines: 600
roadmap: []
claimed_by: Claude Opus 5.6
branch: task/DEMO-04-more-demo-actions
attempts: 0
---

## Goal

Three additions to the browser demo, asked for by the human on 2026-12-23: Bob adds transactions, a client
deletes an old transaction, and the server can tamper with any record, not only the first two.

## Context

- `AGENTS.md` INVARIANTS #1, #10, #12, #27; `docs/sync-protocol.md` § Deletion
- `apps/demo/src/flow.ts`, `apps/demo/src/main.ts`

## Requirements

1. Once Bob has opened the wallet, his panel has its own form to add transactions, signed by his device.
2. Delete writes the next version as a signed, encrypted record with `deleted: true` and a `null` payload
   (INVARIANT #10). The server keeps the row; its `deletedAt` is only a hint that no client reads.
3. A deleted transaction leaves the list and the balance of both clients. Editing or deleting it again is
   refused.
4. The two records to swap are chosen from every served record. Flip and serve-older work on every row,
   deleted and injected ones included.

## Out of scope

- Undoing a deletion, purging after 90 days, conflicts between offline clients

## Acceptance criteria

- [x] Alice verifies a transaction, an edit and a deletion written by Bob
- [x] Serving an older version of a deleted record does not bring it back for a client that saw the deletion
- [x] The server swaps the last record with a deleted one and both are rejected
- [x] The orchestrator runs all three in the browser pane
- [x] Every new or changed export has a unit test, failure paths included
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/DEMO-04-more-demo-actions.md` passes

## Open questions

_None._

## Log

### 2026-12-23 — Claude — Planner and executor

Bob also gets Edit and Delete, since both panels share one wallet view. A deletion at version 1 stays
`bad_payload`: it has nothing to delete, and the existing tests expect it.

Checked in the browser pane: Bob adds, Alice deletes, Bob deletes a record of Alice, the server swaps records
2 and 4 (one deleted), serves an older version of a deleted record and flips a byte of an injected one. Every
attack was rejected on both sides and the balances stayed right.

### 2026-12-23 — Codex — Reviewer (round 1, a22fe6a)

CHANGES REQUESTED: at equal versions a signed edit could replace a deletion that wins by device id, so the
server chose the result. Edge cases: both swap lists kept the same record; a double swap cleared the rollback
warning. Four coverage gaps.

### 2026-12-23 — Claude — Executor (fix round 1)

All fixed. Held records keep `authorDeviceId` and apply the tie-break of `docs/sync-protocol.md` § Conflicts.
The rollback warning is derived from the version served. The coverage gaps have tests. Checked again in the browser pane.

### 2026-12-23 — Claude — Reviewer (round 2, 72674f7)

APPROVE. Round 1 findings are fixed and the tie-break matches the spec; the server alone cannot revive a deletion
a client saw. Six mutations all caught. Not blocking: EC-245.
