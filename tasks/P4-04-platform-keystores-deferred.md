---
id: P4-04
title: Hardware key stores and device-run tests (keystore-expo, keystore-desktop, escrow stores) — deferred
phase: 4
status: blocked
size: L
risk: high
tier: A
human_review: required
depends_on: [P4-02, P4-03, P1a-01]
allowed_paths:
  - packages/keystore-expo/*
  - packages/keystore-desktop/*
  - pnpm-lock.yaml
allow_protected: []
verify:
  - pnpm -F @moneta/keystore-expo typecheck
  - pnpm -F @moneta/keystore-desktop typecheck
max_diff_lines: 900
roadmap:
  - `packages/keystore-expo` (Secure Enclave / StrongBox / TEE), `packages/keystore-web`
claimed_by:
branch:
attempts: 0
---

## Goal

Placeholder for the hardware-backed half of Phase 4, deferred by the human on 2026-12-22
("hardware keys later; push server and web first"). Nothing here is needed for the Phase 6
slice, which runs on `WebKeyStore` and the software stores.

## Context

Read when un-deferred:

- `AGENTS.md` — INVARIANTS #2, #16
- `docs/crypto-spec.md` § Device key store (`keystore-expo`, `keystore-desktop` rows), § Keys at rest on the client, § Recovery-key escrow
- `spikes/1a-hardware-keys/REPORT.md` (P1a-01 output)
- `packages/keystore-web/*` (P4-02, P4-03) — the implemented pattern and its test list

## Requirements

Not final. When the human lifts the deferral the Planner splits this into: `keystore-expo`
(iOS Secure Enclave, Android StrongBox/TEE), `keystore-desktop` (OS keychain pickle key),
recovery-key escrow stores (CloudKit private DB `encryptedValues`, Block Store with an E2EE
check), device-run tests on one iPhone and one Android with StrongBox, and a real-browser run of
`WebKeyStore` (including `CryptoKey` persistence that a Node test cannot prove). Each part
becomes its own ticket with its own `allowed_paths`.

## Acceptance criteria

- [ ] Split into tickets by the Planner; this file then becomes `done` with "split into …" in the Log

## Out of scope

- Everything, until the deferral is lifted

## Open questions

- Deferred by the human (2026-12-22): do not start. Reopen with "un-defer P4-04" in chat.

## Log

### 2026-12-22 — Claude — Planner

Created as a deferred placeholder so the roadmap item is not forgotten; status `blocked` keeps
it out of every executor's pick list.

### 2026-12-22 — Claude — Planner (review round 1)

Depends on P4-03 as well, and is the only ticket of the group that ticks the Phase 4 ROADMAP box (P4-01..P4-03 carry no `roadmap` entry).

### 2026-12-22 — Planner

When un-deferred, start `keystore-expo` from `@animo-id/expo-secure-environment` (`docs/reuse.md`).
Its README documents P-256 signing, StrongBox / TEE selection and the storage level, but no
`wrap` / `unwrap`, which `DeviceKeyStore` needs.
