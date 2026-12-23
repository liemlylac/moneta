---
id: P5-20
title: Assess withholding and checkpoint floors
phase: 5
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-01, P5-08, P5-11, P5-12]
allowed_paths:
  - packages/sync-core/src/sync/integrity.ts
  - packages/sync-core/test/integrity.test.ts
  - packages/sync-core/test/e2e/integrity.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/integrity.test.ts && test -s packages/sync-core/test/e2e/integrity.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/integrity.test.ts test/e2e/integrity.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 760
roadmap: []
claimed_by: codex
branch: task/P5-20-integrity
attempts: 0
---

## Goal

Assess withholding and checkpoint floors.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/crypto-spec.md` § Integrity against a withholding server
- `docs/client-verification.md` § Record pipeline
- `docs/client-verification.md` § Warning catalogue
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-01`, `P5-08`, `P5-11`, `P5-12` before starting.

## Requirements

1. Implement assessHeldSpace(entries, checkpoints, membership, revocations, fullResync) via stubsOnTop(raw), purgeFloors then assessSpace.
2. Supply only verified member checkpoints, preserve device-specific evidence, propagate W9, missing versions, heads and devSeq gaps.
3. Separate incomplete and unconfirmed from W5 after full resync and the rule 3 and rule 4 badge exceptions.
4. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
5. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] A missing middle link heals on re-pull or triggers W5 after resync.
- [x] Test inflated version, invalid floor, active top stub, inactive author, re-addition and a revoked device whose user is still a member.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-20-integrity.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.

### 2026-12-23 — Executor

Read crypto-spec rules 3–7 and client-verification’s pipeline and W5/W9. A known gap makes balances unconfirmed during re-pull. W5 banners wait for full resync. Closing checkpoint gaps badge the removed device. Revocation clears the top-stub banner and preserves rule-4 evidence.
The first gate failed template-expression lint, now fixed. All checks pass under the sandbox exception for `apps/web/test/web-shell.test.ts` → `vite shell > serves from a loopback origin with no proxy` (`listen EPERM` on 127.0.0.1). The continued workspace test run found no other failures.

### 2026-12-23 — Claude — Reviewer (round 1, 64a4542)

CHANGES REQUESTED: an inflated version of a removed user stays a permanent banner (rule 7 says badge); a signed
record with an invalid inner makes a false gap; the floor, removal and W9 paths have no killing test.

### 2026-12-23 — Claude — Executor (fix round 1)

Fixed the five review findings; the gate passes (`GATE_BASE=develop`).

- An inflated version from a removed user's device is now a badge (rules 7 and 5); a revoked device
  of a member stays a banner.
- A signed record whose inner fails the schema counts its link without the inner: no false gap.
- A W9 found only by `assessSpace` now names records, taken from `indexLinks` over the held links.
  For a `prev_hash` mismatch these are both ends of the broken link, as for supplied conflicts.
- A device missing from `authors` still throws: W9 requires `userId`. The precondition (`authors`
  names every device in the evidence) is now commented and tested.
- Mutations applied one at a time and restored: all listed ones are killed except dropping the
  checkpoint `spaceId` check. That mutant is equivalent: `record_hash` covers `space_id`, so a
  foreign checkpoint link never matches an opened inner. The check is kept as defence in depth;
  the reviewer may ask to remove it.

### 2026-12-23 — Claude Sonnet 5.6 — Reviewer (round 2, 3c2dc2e)

APPROVE. All round 1 findings are closed; verify commands and the full gate pass, 37 mutations run. The
checkpoint `spaceId` mutant is equivalent (`record_hash` covers `space_id`). One nit (no test with a local
and a supplied conflict on one device) and edge cases EC-246 to EC-250.
