---
id: P5-54
title: Link two software devices over the encrypted inbox
phase: 5′
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-08, P5-46, P5-52, P2b-12, P1b-38]
allowed_paths:
  - packages/sync-core/src/client/device-link.ts
  - packages/sync-core/test/device-link.test.ts
  - packages/sync-core/test/e2e/device-link.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/device-link.test.ts && test -s packages/sync-core/test/e2e/device-link.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/device-link.test.ts test/e2e/device-link.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 600
roadmap: []
claimed_by: codex
branch: task/P5-54-device-link
attempts: 0
---

## Goal

Link two software devices over the encrypted inbox.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5′ and Phase 6
- `docs/crypto-spec.md` § Recovery, Device link and Recovery-key escrow
- `docs/client-api.md` § Keys and Devices
- `docs/identity-and-auth.md` § DPoP and Devices
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-08`, `P5-46`, `P5-52`, `P2b-12` before starting.

## Requirements

1. Use createLinkOffer, QR encode and decode, acceptLinkQr, completeLinkOffer and the directional LinkChannel through the approved to-device inbox.
2. Simulate scanning in memory.
3. Check the peer identity, transcript and user confirmation, enforce device cap and bind the new certificate to its DPoP key.
4. Acknowledge every listed message once processed or rejected (client-api § To-device inbox); only a verified one advances the link.
5. Use the published @moneta/protocol registry, Zod schemas and codecs for every wire boundary in scope. Do not define parallel DTOs or new endpoints.
6. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
7. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`, `@moneta/protocol`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Two fresh stores share the intended owner keys but distinct device keys.
- [x] Swapped server, replayed message, corrupt relay, canceled confirmation and sixth device fail without certification.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-54-device-link.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Wire integration waits for the referenced catalogue and shared contracts.

### 2026-12-29 — Codex — Executor

QR inbox helpers carry owner keys, raw DSK and signed certificate JSON. Recovery resume enrolls.
Server, confirmation, replay and cap mutations failed tests and were restored.
Skill checker only. Two web tests need sockets. Integrator runs the full gate.

### 2026-12-29 — Claude Opus 5.6 — Review: CHANGES REQUESTED

1. **Blocking.** `linkDevices` holds the key stores and sessions of both devices in one call, so no real pair of devices can run it, and
   `dskPub !== toBase64url(dsk)` compares with a value only the other device has. Split it into two independent halves, one for the new
   device (offer, QR, receive keys, send `dsk_pub`, receive the certificate, `resume`) and one for the certified device (scan, confirm,
   send keys, receive `dsk_pub`, check the cap, sign, send). They share nothing but the QR text and the inbox. The tests run both
   halves concurrently over one relay; "simulate scanning in memory" means passing the QR string only.
2. **Blocking.** An empty mailbox throws `link message missing`. The new device polls while it shows the QR (client-api § To-device
   inbox), and each side waits for the other. Poll through an injected wait, stop on an `AbortSignal` and at a bounded deadline;
   after a cancel nothing more is sent, signed, saved or registered.
3. **Blocking.** The certified device's own mailbox also carries `sas` and `verify` messages. They are acknowledged unread and lost.
   Hand every item of another type to a required callback and acknowledge it only after that resolves; if it rejects, do not
   acknowledge it, and it must not hide the link message either. Test it.
4. The user confirmation belongs to the certified device and comes before any key leaves it. Keep that test on the split version.

`max_diff_lines` 400 -> 560 for the two halves and their tests.

### 2026-12-29 — Codex — Executor (fix round)

Split offer and acceptance. Only QR text crosses directly. The reply uses fromDeviceId for routing.
Certified confirmation precedes transfer. Polling uses injected waits and a two-minute default deadline.
Abort guards cover signing, sends and saves. Failed non-link dispatch stays queued without hiding replies.
Bypassing confirmation, dispatch or same-key refusal each failed a test. Restored all three.
Skill checker only. The integrator runs the full gate.

### 2026-12-29 — Claude Opus 5.6 — Review 2: APPROVE

All four findings are settled. The halves share only the QR text and the inbox. No key leaves the certified device before its user
confirms; the cap is checked before the keys leave and again before signing. The new device checks the returned certificate, its own
`dsk_pub` and the UEK binding through `resume`. Abort and deadline guard signing, sends and saves. Items of another type go to the
callback and stay queued when it rejects.
Integration duty (P5-58): `onOther` must store the item durably before it resolves, because the item is acknowledged right after.

`max_diff_lines` 560 -> 600: the first gate run failed only on size (567), from this review entry. The code is unchanged.
