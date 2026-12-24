---
id: P3-51
title: Keys port: atomic first upload, backup and key rotation (memory + conformance)
phase: 3
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-34]
allowed_paths:
  - apps/api/src/storage/ports/keys.ts
  - apps/api/src/storage/ports/devices.ts
  - apps/api/src/storage/memory/keys.ts
  - apps/api/src/storage/memory/users.ts
  - apps/api/src/storage/memory/devices.ts
  - apps/api/src/storage/memory/index.ts
  - apps/api/test/storage/conformance/key-upload.ts
  - apps/api/test/storage/memory-key-upload.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/storage/memory-key-upload.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 700
roadmap: []
claimed_by: claude-sonnet-5-6
branch: task/P3-51-ports-key-upload-rotation
attempts: 0
---

## Goal

The public keys, backup blob, certificate and device of a first upload, and a key rotation, are each one write.

## Context

- `AGENTS.md` — INVARIANTS #1, #12, #13, #22
- `docs/server.md` § Storage ports (the paragraph after the table); `docs/client-api.md` § Directory and backup
- `docs/crypto-spec.md` § Device certificate, § Device revocation; `docs/identity-and-auth.md` § Devices
- `tasks/P3-33b-ports-sessions-device-cap.md` Log (key binding), `tasks/P3-34-ports-keys-userspaces-media.md` Log (Q5)

## Requirements

1. `Devices` stays the only owner of certificates and revocations.
2. `initialize(userId, { umkPub, uekBinding, backupBlob }, device, cap, from)` writes everything or nothing, with the
   family, cap and withdrawn-key rules of `Devices.register`. An identical repeat succeeds; other keys are a conflict.
3. `putBackup(userId, umkPub, backupBlob)` is a `conflict` for a UMK that is not the current one.
4. `rotate(...)` replaces keys, backup and certificates in one write, conditional on the current UMK and on the active
   device set, as the catalogue says; sessions and outbox entries follow the spec.
5. The port treats keys and signatures as opaque bytes; the caller verifies them (P3-33b rule).

## Acceptance criteria

- [x] A failed step (cap, key binding, outbox append) leaves no key, blob, device or session change
- [x] Two parallel first uploads: one wins; the other sees a conflict or the identical result
- [x] A rotation racing a device registration or revocation never drops or revives a device
- [x] Refused calls change nothing; copies in and out; every race runs in both call orders
- [x] The conformance suite uses public ports only and fails for mutations of the adapter
- [x] Every export has a unit test, failure paths included
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-51-ports-key-upload-rotation.md` passes

## Out of scope

- Endpoints, signature checks, Postgres

## Open questions

_None._

## Log

### 2026-12-24 — Claude Opus 5.6 — Planner

From P3-34 Q5.

### 2026-12-24 — claude-sonnet-5-6 — Executor

Done; 24 mutations of the adapter (non-atomic checks included) each fail the tests. Readings:

- `Devices.register` takes the UMK the certificate was verified under; once keys are published it is required, else
  `conflict`. Without this a registration queued behind a rotation adds a device with an old-UMK certificate.
- The spec names no outbox entry and no session change for first upload or rotation: none appended, families stay.
- A repeat is compared with the stored keys, blob and certificate; after `putBackup` an old first upload conflicts.
  A repeat of the last accepted rotation is a no-op, also after later writes. `rotate` stores `handleClaim` as given.
- For 3c: the username rule of `handleClaim` is the caller's, and a claim write added later must be conditional
  on the UMK. A revocation verified before a rotation still applies after it (it only removes access).

### 2026-12-24 — Claude Opus 5.6 (orchestrator) — Reviewer: APPROVE (e081f6d)

Stand-in for Codex, same vendor, allowed by the human for now. Matches docs/client-api.md § Directory and backup: first upload and rotation are one write each, conditional on the current UMK and the exact active device set; identical repeats succeed. The extra umkPub argument of Devices.register is accepted, it closes the race of a registration behind a rotation.
