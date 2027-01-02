---
id: P5-100
title: Create and admit only certificates with a derived device id
phase: 5
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-99]
allowed_paths:
  - packages/sync-core/src/client/recovery.ts
  - packages/sync-core/src/client/device-link.ts
  - packages/sync-core/src/client/remote-sync.ts
  - packages/sync-core/src/sync/directory.ts
  - packages/sync-core/src/sync/apply-records.ts
  - packages/sync-core/src/sync/obligations.ts
  - packages/sync-core/src/local/certificate-store.ts
  - packages/sync-core/src/presentation/screen-model.ts
  - packages/sync-core/test/apply-records.test.ts
  - packages/sync-core/test/certificate-store.test.ts
  - packages/sync-core/test/device-link.test.ts
  - packages/sync-core/test/directory.test.ts
  - packages/sync-core/test/e2e/certificate-store.test.ts
  - packages/sync-core/test/e2e/contacts.test.ts
  - packages/sync-core/test/e2e/device-link.test.ts
  - packages/sync-core/test/e2e/directory.test.ts
  - packages/sync-core/test/e2e/pull.test.ts
  - packages/sync-core/test/e2e/recovery.test.ts
  - packages/sync-core/test/e2e/refused-winner.test.ts
  - packages/sync-core/test/e2e/remote-sync.test.ts
  - packages/sync-core/test/e2e/sqlite-certificates.test.ts
  - packages/sync-core/test/obligations.test.ts
  - packages/sync-core/test/recovery.test.ts
  - packages/sync-core/test/screen-model.test.ts
  - packages/sync-core/test/sqlite-certificates.test.ts
  - packages/sync-core/test/support/device-id.ts
  - apps/cli/src/dispatch.ts
  - apps/cli/test/cli-shell.test.ts
  - apps/cli/test/support/hostile-api-fixtures.ts
  - apps/demo/src/flow.ts
  - apps/demo/test/actions.test.ts
  - apps/demo/test/flow.test.ts
allow_protected:
  - packages/sync-core/test/apply-records.test.ts
  - packages/sync-core/test/certificate-store.test.ts
  - packages/sync-core/test/device-link.test.ts
  - packages/sync-core/test/directory.test.ts
  - packages/sync-core/test/e2e/certificate-store.test.ts
  - packages/sync-core/test/e2e/contacts.test.ts
  - packages/sync-core/test/e2e/device-link.test.ts
  - packages/sync-core/test/e2e/directory.test.ts
  - packages/sync-core/test/e2e/pull.test.ts
  - packages/sync-core/test/e2e/recovery.test.ts
  - packages/sync-core/test/e2e/refused-winner.test.ts
  - packages/sync-core/test/e2e/remote-sync.test.ts
  - packages/sync-core/test/e2e/sqlite-certificates.test.ts
  - packages/sync-core/test/obligations.test.ts
  - packages/sync-core/test/recovery.test.ts
  - packages/sync-core/test/screen-model.test.ts
  - packages/sync-core/test/sqlite-certificates.test.ts
  - packages/sync-core/test/support/device-id.ts
  - apps/cli/test/cli-shell.test.ts
  - apps/cli/test/support/hostile-api-fixtures.ts
  - apps/demo/test/actions.test.ts
  - apps/demo/test/flow.test.ts
verify:
  - pnpm -F @moneta/sync-core exec vitest run --passWithNoTests=false
  - pnpm typecheck
max_diff_lines: 900
roadmap: []
claimed_by: codex
branch: task/P5-100-admit-derived-ids
attempts: 0
---

## Goal

A client never creates, stores or uses a certificate whose device id does not match its owner and key (EC-365).

## Context

- `docs/crypto-spec.md` § Device ID; `docs/client-verification.md` step 2; Logs of `P5-94`, `P5-98`, `P5-99`

## Requirements

1. Every place that signs a device certificate uses `deriveDeviceId`.
2. The directory merge refuses a mismatch as `device_id_mismatch`, history certificates included: never stored, used, sealed to or
   reported as a new device (W8). The certificate store refuses it on save and on read.
3. The cross-user conflict filter of P5-94 in `remote-sync.ts` stays as a second line; say in a comment why it can no longer trigger.
4. Existing tests change only in how fixtures get their device id. No assertion is dropped or weakened. Put the shared helper in
   `packages/sync-core/test/support/`.

5. `presentation/screen-model.ts` checks device ids (`revokeDevice`, `devices`) with `DeviceCert.shape.deviceId`, not `z.uuidv7()`: with
   v8 ids nobody could revoke a device from the UI. The same holds for `apps/cli/src/dispatch.ts`.

## Acceptance criteria

- [x] A valid signature over another user's device id is refused, whoever is looked up first, and the honest device still resolves
- [x] First upload, recovery and device link create ids that another client admits
- [x] EC-365 is covered by an end-to-end test
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-100-admit-derived-ids.md` passes

## Out of scope

- The server check, and the frozen vectors.

## Open questions

_None._

## Log

### 2026-12-30 — Claude Opus 5.6 — Planner

Second code ticket of EC-365. It touches many fixtures: launch it when few other sync-core tickets are open.

### 2027-01-02 — Codex — Executor

Derived every issued certificate ID from its owner and DSK. Resume and link verify the ID before use.
Directory rejects mismatched live and history certificates as device_id_mismatch; mismatched held
certificates fail closed. History proofs have no live admission path in the existing directory.
Certificate store checks IDs on both save and read. Kept the cross-user conflict filter for collisions.
Device schemas cover UI revoke/list, CLI warnings, rejected-row hints and revocation obligations.
Shared fixtures use real DSKs; sorted IDs where tests need ordering. Existing P5-94 collision test
simulates a hash collision; original assertions retained. EC-365 searches both orders on a fresh
pull, authenticates the honest record and rejects the attacker record; only honest certs are saved.
First upload, restore and link certificates are admitted by independent directory clients.
Mutation tests caught missing live/history/held ID checks, certificate-store check, resume/link
checks, demo verification, hint schema and obligation ID schema. All mutations restored.
Narrowed directory-form allowed_paths/allow_protected to their actual file entries for scope checks.
check.py passed scope, lint, format, typechecks and touched/affected package tests. Full sync-core
verify: 1247 passed. CLI: 33 passed; demo: 103 passed. Gate typecheck and ticket verifies passed.
Full gate initially rejected directory path syntax and lint; fixed both. Repository test gate
blocked by sandbox listen EPERM on 127.0.0.1 in web browser-deps tests; gate box left open.
No commit per human instructions. Frozen vectors unchanged.

### 2027-01-02 — Codex gpt-6.2-sol — Reviewer

APPROVE at `d4a6000`; the certificate-store conflict test gap is closed. Full gate passed.
