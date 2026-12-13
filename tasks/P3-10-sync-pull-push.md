---
id: P3-10
title: Sync group — pull and idempotent batch push with per-wallet seq
phase: 3
status: done
size: L
risk: high
tier: A
human_review: required
depends_on: [P3-09]
allowed_paths:
  - apps/api/src/sync/*
  - apps/api/test/sync/*
  - apps/api/test/helpers/*
allow_protected: []
verify:
  - docker compose up -d
  - pnpm -F @moneta/api test -- sync
max_diff_lines: 600
roadmap:
  - '`GET /sync?walletId=&since=&limit=` → records + `nextSeq`'
  - '`POST /sync/batch` — idempotent by `record_id`'
claimed_by:
branch:
attempts: 0
---

## Goal

Members of a wallet can push encrypted records and pull them back in `seq` order, with retries
never creating duplicates and concurrent pushes never producing gaps or duplicate `seq`s.

## Context

- `AGENTS.md` — INVARIANTS #1, #3, #5, #7, #10
- `docs/sync-protocol.md` — whole file, especially § Pull, § Push, § Conflict, § Deletion
- `packages/schema/src/envelope.ts` — wire shape; validate with it
- `packages/sync-core/src/engine.ts` — the client interface this must satisfy

## Requirements

1. `GET /sync?walletId=&since=&limit=` (limit ≤ 500, default 500) → `{ records, nextSeq, hasMore }`
   ordered by `seq`. Members only.
2. `POST /sync/batch { walletId, records: Envelope[] (no seq) }` → `{ seqByRecordId }`.
   In one transaction: lock the wallet row, `UPDATE wallets SET last_seq = last_seq + n RETURNING`,
   then `INSERT … ON CONFLICT (record_id) DO UPDATE` assigning new seqs.
3. LWW on conflict: only overwrite when incoming `(updated_at, device_id)` is greater than stored
   (string compare on device_id as tiebreak, per spec). A losing write still returns the stored seq.
4. Reject a record whose `keyVersion` ≠ the wallet's current `key_version` (409) — prevents writes
   with a revoked key after rotation.
5. Viewers cannot push (403). Deletion is a push with `deletedAt` set; never `DELETE`.
6. Logs only contain allowed fields (INVARIANT #3).

## Acceptance criteria

- [ ] Test: push 5 → pull returns 5 with seqs 1..5; pushing the same batch again → still 5 rows
- [ ] Test: 10 concurrent pushes of 10 records each → 100 rows, seqs exactly 1..100, no gaps
- [ ] Test: older `updated_at` does not overwrite newer; equal timestamps resolved by device_id
- [ ] Test: pull pagination with `limit=2` returns everything once, `hasMore` false at the end
- [ ] Test: stale `keyVersion` → 409
- [ ] `scripts/ai/gate.sh tasks/P3-10-sync-pull-push.md` passes

## Out of scope

- WebSocket notifications (P3-13), tombstone purge job (Phase 4).

## Open questions

_None._

## Log

### 2026-12-09 — Claude — Planner

Created. Requirement 4 (reject stale key_version) is a planner addition implied by rotation
semantics — reviewer: check it against the spec.

### 2026-12-13 — Claude — Planner

Superseded by ROADMAP v2 (design adopted 2026-12-09). Not started; re-planned as new
Phase 3 tickets once Phase 1b and 2b are done. Do not execute this ticket.
