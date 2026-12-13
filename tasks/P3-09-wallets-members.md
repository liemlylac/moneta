---
id: P3-09
title: Sync group — wallets and wallet members
phase: 3
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-04]
allowed_paths:
  - apps/api/src/sync/*
  - apps/api/src/app.module.ts
  - apps/api/test/sync/*
  - apps/api/test/helpers/*
allow_protected: []
verify:
  - docker compose up -d
  - pnpm -F @moneta/api test -- sync
max_diff_lines: 500
roadmap:
  - "`GET /sync/wallets` — wallet list + the current user's `wrappedKey`"
  - '`POST /wallets` / `POST /wallets/:id/members` / `DELETE /wallets/:id/members/:userId`'
claimed_by:
branch:
attempts: 0
---

## Goal

Users can create wallets, add members (with a wallet key the client already sealed for them) and
remove members — the server only stores opaque `wrappedKey` blobs.

## Context

- `AGENTS.md` — INVARIANTS #1, #7
- `docs/crypto-spec.md` § Wallet keys
- `packages/crypto/src/wallet.ts` — `sealWalletKey` / `openWalletKey` (use them in tests)

## Requirements

1. `POST /wallets { walletId, wrappedKey }` — client-generated UUIDv7 id; caller becomes `owner`
   at `key_version = 1`. Idempotent on `walletId` for the same owner.
2. `GET /sync/wallets` → `[{ walletId, keyVersion, role, wrappedKey, lastSeq }]` for the caller.
3. `GET /users/lookup?email=` → `{ userId, pk }` — needed so the owner can seal the key for a new
   member. Same response shape timing for unknown email (404, no enumeration detail).
   _This is part of the sync group; it returns only a public key._
4. `POST /wallets/:id/members { userId, wrappedKey, role }` — owner only; `key_version` = wallet's
   current.
5. `DELETE /wallets/:id/members/:userId` — owner only; deletes the row. Does **not** rotate (the
   client calls P3-11 rotate; the UI enforces the order). Owner cannot remove themselves.

## Acceptance criteria

- [ ] Test: A creates wallet, adds B with a key sealed by `@moneta/crypto`; B's `GET /sync/wallets`
      returns a `wrappedKey` that B opens to the original wallet key
- [ ] Test: non-owner cannot add/remove members (403); non-member sees nothing (404)
- [ ] `scripts/ai/gate.sh tasks/P3-09-wallets-members.md` passes

## Out of scope

- Key rotation (P3-11), records (P3-10).

## Open questions

- `GET /users/lookup` is a planner addition (needed to fetch a member's `pk`). Liem: confirm.

## Log

### 2026-12-09 — Claude — Planner

Created.

### 2026-12-13 — Claude — Planner

Superseded by ROADMAP v2 (design adopted 2026-12-09). Not started; re-planned as new
Phase 3 tickets once Phase 1b and 2b are done. Do not execute this ticket.
