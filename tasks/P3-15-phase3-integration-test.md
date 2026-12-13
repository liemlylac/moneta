---
id: P3-15
title: Phase 3 done-when — two-user end-to-end integration test against real Postgres
phase: 3
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-06, P3-07, P3-08, P3-12, P3-13, P3-14]
allowed_paths:
  - apps/api/test/e2e/*
  - apps/api/test/helpers/*
  - .github/workflows/ci.yml
allow_protected:
  - .github/workflows/ci.yml
verify:
  - docker compose up -d
  - pnpm -F @moneta/api test -- e2e
max_diff_lines: 500
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Prove Phase 3's "Done when": 2 users share a wallet, pull/push and revoke, against a real Postgres,
using only `@moneta/crypto` on the client side — and run it in CI.

## Context

- `ROADMAP.md` Phase 3 § Done when
- `packages/crypto/test/scenario.test.ts` — mirror its flow, but over HTTP

## Requirements

1. Test client helper that does what a real client would: `deriveKeys`, register/login, seal and
   open wallet keys, encrypt/decrypt records — talking to the API over HTTP (`app.inject` or a port).
2. Scenario: A and B register → A creates wallet → A pushes 3 records → A adds B → B pulls and
   decrypts all 3 → B pushes 1 → A pulls it → A removes B and rotates → A pushes 1 more →
   B can no longer pull (403) and B's old key cannot decrypt the new record.
3. Add Postgres + Redis services to CI so this test runs on every PR.

## Acceptance criteria

- [ ] The scenario passes locally and in CI
- [ ] Database contains no plaintext from the test payloads (grep the dump for a marker string)
- [ ] `scripts/ai/gate.sh tasks/P3-15-phase3-integration-test.md` passes
- [ ] Human ticks the Phase 3 "Done when" in ROADMAP after reviewing

## Out of scope

- Any new endpoint. If the scenario needs one, block and ask.

## Open questions

_None._

## Log

### 2026-12-09 — Claude — Planner

Created.

### 2026-12-13 — Claude — Planner

Superseded by ROADMAP v2 (design adopted 2026-12-09). Not started; re-planned as new
Phase 3 tickets once Phase 1b and 2b are done. Do not execute this ticket.
