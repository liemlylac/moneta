---
id: P5-22
title: Classify encrypted content and validate inner payloads
phase: 5
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-01, P5-08, P2b-08]
allowed_paths:
  - packages/sync-core/src/sync/payload.ts
  - packages/sync-core/test/payload.test.ts
  - packages/sync-core/test/e2e/payload.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/payload.test.ts && test -s packages/sync-core/test/e2e/payload.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/payload.test.ts test/e2e/payload.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Classify encrypted content and validate inner payloads.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/client-verification.md` § Record pipeline
- `docs/crypto-spec.md` § Records and Record kinds
- `docs/crypto-spec.md` § Record format
- `docs/spaces.md` § Wallet payloads and History visibility
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-01`, `P5-08`, `P2b-08` before starting.

## Requirements

1. Implement readPayload for authenticated candidates with verified epoch authorization and keyring verdict supplied.
2. Use verifyRecord with actual rights and the prescribed keys, RecordInner, migrate and strict kind schemas.
3. Enforce space kind, key class, null-on-delete and nested personal signatures.
4. Recognize K_pub only for epoch.
5. Handle superseded before hidden, skipped, pending_key, newer_format and typed invalid reasons.
6. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
7. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Signed examples exercise each classification, EK then HK, missing key versus bad ciphertext, wrong kind, malformed deletion, invalid inner signature and future format without decryption.
- [ ] No unvalidated payload returns as verified.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-22-payload.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.
