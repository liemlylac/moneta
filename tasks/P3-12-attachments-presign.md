---
id: P3-12
title: Sync group — presigned upload/download URLs for encrypted attachments
phase: 3
status: done
size: M
risk: medium
tier: B
human_review: optional
depends_on: [P3-09]
allowed_paths:
  - apps/api/src/attachments/*
  - apps/api/src/app.module.ts
  - apps/api/src/config.ts
  - apps/api/test/attachments/*
  - apps/api/package.json
  - pnpm-lock.yaml
allow_protected: []
verify:
  - pnpm -F @moneta/api test -- attachments
max_diff_lines: 400
roadmap:
  - '`POST /attachments/presign` (upload) + `GET /attachments/:id/presign` (download)'
claimed_by:
branch:
attempts: 0
---

## Goal

Clients upload already-encrypted files straight to S3/R2 and fetch them back; the API only issues
short-lived URLs to wallet members.

## Context

- `docs/crypto-spec.md` § File attachments
- `.env.example` — `S3_*`

## Requirements

1. `POST /attachments/presign { walletId, attachmentId }` → `{ url, expiresAt }` (PUT, 5 min,
   max size 20MB via policy). Editors/owners only. Inserts the `attachments` row.
2. `GET /attachments/:id/presign` → `{ url, expiresAt }` (GET, 5 min). Members only.
3. Object key `w/<walletId>/<attachmentId>` — no filename, no mime type.
4. S3 client behind an interface so tests use a fake; no network in tests.

## Acceptance criteria

- [ ] Test: non-member gets 404 for both endpoints
- [ ] Test: object key and URL contain no client-supplied filename or content type
- [ ] `scripts/ai/gate.sh tasks/P3-12-attachments-presign.md` passes

## Out of scope

- Deleting objects when records are purged (Phase 4 purge job).

## Open questions

_None._

## Log

### 2026-12-09 — Claude — Planner

Created.

### 2026-12-13 — Claude — Planner

Superseded by ROADMAP v2 (design adopted 2026-12-09). Not started; re-planned as new
Phase 3 tickets once Phase 1b and 2b are done. Do not execute this ticket.
