---
id: P3-02
title: Drizzle schema and first migration for the server database
phase: 3
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-01]
allowed_paths:
  - apps/api/src/db/*
  - apps/api/drizzle/*
  - apps/api/drizzle.config.ts
  - apps/api/test/db/*
  - apps/api/package.json
  - apps/api/src/config.ts
  - pnpm-lock.yaml
allow_protected: []
verify:
  - docker compose up -d postgres
  - pnpm -F @moneta/api test -- db
max_diff_lines: 600
roadmap:
  - Drizzle migrations, schema exactly as in `docs/crypto-spec.md`
  - Per-wallet `seq` sequence, unique index on `(wallet_id, seq)`
claimed_by:
branch:
attempts: 0
---

## Goal

The complete Phase 3 Postgres schema as Drizzle definitions plus a migration, with tests that make
INVARIANT #1 (no financial plaintext on the server) and #6 (no floats) fail CI if ever violated.

## Context

- `AGENTS.md` — INVARIANTS #1, #5, #6, #7, #10
- `docs/crypto-spec.md` § User keys, § Wallet keys, § Envelope, § Accepted metadata leakage
- `docs/sync-protocol.md` § Cursor, § Deletion
- `packages/schema/src/envelope.ts` — the `records` row as the client sees it

## Requirements

Tables (snake_case columns):

1. `users`: `id uuid pk`, `email citext unique`, `client_salt bytea` (Argon2id salt the client
   uses), `auth_hash bytea` + `auth_salt bytea` (server's Argon2id of `authKey`), `pk bytea`,
   `enc_priv_key bytea`, `enc_priv_key_recovery bytea`, `created_at`.
2. `devices`: `id uuid pk`, `user_id fk`, `name text`, `created_at`, `last_seen_at`, `revoked_at`.
3. `wallets`: `id uuid pk` (client-generated), `owner_id fk`, `key_version smallint`,
   `last_seq bigint not null default 0`, `created_at`. **No name column** — the wallet name is an
   encrypted `wallet_meta` record.
4. `wallet_members`: `wallet_id`, `user_id`, `wrapped_key bytea`, `key_version smallint`,
   `role text check in ('owner','editor','viewer')`; pk `(wallet_id, user_id)`.
5. `records`: **exactly** the columns and indexes in `docs/crypto-spec.md` § Envelope.
6. `attachments`: `id uuid pk`, `wallet_id fk`, `object_key text`, `created_at`. No size, no mime.
7. `audit_log`: `id bigserial`, `at`, `user_id`, `device_id`, `action text`, `wallet_id null`,
   `record_id null`. Metadata only.

Refresh tokens live in Redis (P3-05), not Postgres. `pnpm -F @moneta/api db:migrate` script
applies migrations to `DATABASE_URL`.

## Acceptance criteria

- [ ] Migration applies cleanly to the docker-compose Postgres and is re-runnable
- [ ] Test reads `information_schema.columns` for `records` and asserts the column set equals the
      spec list exactly (adding a column must fail this test)
- [ ] Test asserts no column in any table is named one of the banned names in INVARIANT #1
- [ ] Test asserts no column in any table is `real`, `double precision` or `numeric` (#6)
- [ ] Unique index `(wallet_id, seq)` exists on `records`
- [ ] `scripts/ai/gate.sh tasks/P3-02-db-schema.md` passes

## Out of scope

- Row-Level Security and audit writes (P3-14). Any repository/service code.

## Open questions

- **Login identifier = email** (planner default). Liem: confirm or change before this starts.

## Log

### 2026-12-09 — Claude — Planner

Created. `role` values and the email identifier are planner defaults, not in the spec yet.

### 2026-12-13 — Claude — Planner

Superseded by ROADMAP v2 (design adopted 2026-12-09). Not started; re-planned as new
Phase 3 tickets once Phase 1b and 2b are done. Do not execute this ticket.
