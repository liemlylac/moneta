---
id: DEMO-01
title: Browser demo of an end-to-end encrypted shared wallet (in-memory, no server)
phase: demo
status: review
size: M
risk: medium
tier: B
human_review: optional
depends_on: []
allowed_paths:
  - apps/demo/**
  - packages/crypto/src/index.ts
  - packages/crypto/src/v2/index.ts
  - pnpm-lock.yaml
  - tasks/DEMO-01-browser-e2ee-demo.md
  - tasks/EDGE-CASES.md
allow_protected: []
verify:
  - pnpm install --frozen-lockfile=false
  - pnpm -F @moneta/demo test
  - pnpm -F @moneta/demo typecheck
  - pnpm -F @moneta/demo build
  - pnpm lint
max_diff_lines: 1500
roadmap: []
claimed_by: Claude Opus 5.5
branch: task/DEMO-01-browser-e2ee-demo
attempts: 0
---

## Goal

A demo the human can open in a browser today: two simulated users share a wallet whose data is
encrypted and signed on the client with the v2 code already in `packages/crypto`, while a
simulated server shows only what it really sees. Asked for by the human on 2026-12-18 ("a demo as
soon as possible"). It runs ahead of the phase order on purpose: it is a throwaway showcase, not
the product client (Phase 5′/7), and nothing else may depend on it.

## Context

- `AGENTS.md` — INVARIANTS #2, #3, #4, #6, #7, #12, #17, #27 and Code conventions
- `docs/crypto-spec.md` § Key hierarchy, § Records, § SAS (read only)
- `packages/crypto/src/v2/*` and `packages/crypto/test/v2/e2e/*.test.ts` (how the v2 API is used),
  `packages/crypto/src/v2/testing/memory-keystore.ts`

## Requirements

1. New workspace package `apps/demo` (`@moneta/demo`): Vite + TypeScript, plain DOM or a tiny
   framework already in the lockfile; static build (`pnpm -F @moneta/demo dev` / `build`). No
   network calls, no API server.
2. `packages/crypto/src/v2/index.ts` re-exports the v2 modules the demo needs, and
   `packages/crypto/src/index.ts` adds `export * as v2 from './v2/index.js'`. No new crypto logic;
   no change to v1 code or to any vector. If a helper (e.g. random space key) is missing, add a
   thin wrapper in `v2/index.ts` over an existing v2 function only.
3. The demo imports crypto only from `@moneta/crypto` (INVARIANT #2; never `@noble/*` or WebCrypto
   in `apps/*`). Keys live in `MemoryKeyStore`; nothing is written to localStorage, IndexedDB or
   cookies (INVARIANT #17). No `console.*` (INVARIANT #3).
4. A headless flow module `apps/demo/src/flow.ts` (unit-tested, no DOM) and a UI on top of it:
   - Alice and Bob: generate user keys (UMK, UEK) and a device with a certificate.
   - Alice creates a wallet (space, one epoch key), adds transactions: integer amounts in the
     currency's smallest unit (INVARIANT #6), client-generated UUIDv7 record ids (INVARIANT #7),
     encrypted and signed with the v2 record functions and the full AAD (INVARIANT #4).
   - A **server panel** lists exactly the envelope fields the server stores (ids, seq, epoch,
     dev_seq, version, hex ciphertext prefix), never a decrypted value.
   - Alice shares the wallet with Bob: the epoch key sealed to Bob's UEK with the v2 HPKE
     `sealKey`. Bob opens it, verifies every record (signature → device cert → UMK, rollback
     guard) and shows the same balance.
   - Alice and Bob compare a SAS (emoji / number) with the v2 SAS functions.
   - Attack buttons on the server panel: flip a ciphertext byte, swap two records' ciphertexts,
     serve an older version, inject a record signed by an unknown device. Bob's view shows the
     rejection with a clear message for each and never shows the tampered value (INVARIANT #27).
5. A banner states: "Demo — simplified keyring (one epoch, no member removal or rotation); not the
   Moneta protocol client." Keyring rules (P1b-27 … P1b-30) are out of scope.
6. `apps/demo/README.md`: how to run it (one command) and what each step shows.

## Acceptance criteria

- [x] `flow.test.ts`: share → Bob reads the same balance; each of the four attacks is rejected and
      the honest records still read; failure paths of every exported flow function
- [ ] `pnpm -F @moneta/demo build` produces a static site; the orchestrator opens it in the browser
      pane and every step works
- [x] `pnpm lint` passes with no rule disabled
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/DEMO-01-browser-e2ee-demo.md` passes

## Out of scope

`apps/api`, `apps/web`, `apps/mobile`; keyring transitions; persistence; styling beyond readable.
Edge cases found while building go into `tasks/EDGE-CASES.md`, not into this ticket's scope.

## Open questions

_None._

## Log

### 2026-12-18 — Claude Opus 5.5 — Planner

Created on the human's request for an early demo. Reuses only v2 code already merged on `develop`.

### 2026-12-18 — Claude Opus 5.5 — Executor

Built `apps/demo` (Vite + plain DOM, no framework): `src/flow.ts` is the headless flow (in-memory
`DemoServer`, clients, wallet, share, read/verify, SAS, attacks), `src/main.ts` the UI on top,
`test/flow.test.ts` 24 tests (share, the four attacks plus unknown device and non-member writer,
failure paths of every export). `packages/crypto/src/v2/index.ts` re-exports device-keystore,
identity, records, hpke, sas and `MemoryKeyStore`; `src/index.ts` adds `export * as v2`.
Gate passed on the first run; build, tests, typecheck, lint and format green.

Decisions and readings:

- `generateSpaceKey()` in `v2/index.ts` is `randomBytes(KEY_LENGTH)` from `@noble/hashes` (no v2
  function returns a fresh 32-byte key; `generatePepper` would be the wrong meaning).
- Payload is `{ amount, currency: 'VND', note }`, Zod-checked after decryption; `schema_version`
  = 1 stays in the plaintext header / AAD (INVARIANT #5). Amounts are whole đồng, parsed without
  `parseFloat`.
- Author UMKs are pinned on first use from the simulated directory; a SAS match upgrades both pins
  to `verified`. `shareWallet` refuses a UEK not signed by the pinned UMK (INVARIANT #13) and a
  changed UMK.
- Readers keep the last verified version per record; a tampered copy of a record already seen is
  rejected and the verified value stays shown (INVARIANT #27). The per-device `prev_hash` chain is
  written correctly but not checked on read (EC-32).
- New edge cases EC-30 … EC-33 in `tasks/EDGE-CASES.md` (simplified keyring limits of the demo).

Reviewer: smoke-tested the built site in the browser pane (all six steps, the four attacks and
restore work); the acceptance box for the orchestrator's browser check is left open. Run with
`pnpm install && pnpm -F @moneta/demo dev`.
