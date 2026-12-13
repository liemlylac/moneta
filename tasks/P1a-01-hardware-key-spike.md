---
id: P1a-01
title: Hardware key spike on real iPhone, Android and browser
phase: 1a
status: todo
size: M
risk: medium
tier: B
human_review: required
depends_on: []
allowed_paths:
  - spikes/1a-hardware-keys/*
allow_protected: []
verify:
  - test -f spikes/1a-hardware-keys/REPORT.md
  - pnpm lint
  - pnpm format:check
max_diff_lines: 600
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Confirm or amend D3/D7/D13 with evidence from real devices before any crypto v2 code relies on
them. Timeboxed: 3 days. The code is throwaway; the report is the deliverable.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `ROADMAP.md` § Phase 1a
- `docs/crypto-spec.md` § Key hierarchy, § Device key store,
  § Keys at rest on the client
- `docs/sync-protocol.md` § Client storage

## Requirements

1. A throwaway Expo app (outside the pnpm workspace, under `spikes/1a-hardware-keys/`) that on
   iOS (Secure Enclave) and Android (StrongBox, else TEE): generates a non-exportable P-256 key,
   signs, exports the public key, and wraps/unwraps 32 bytes with a hardware key.
2. The same in a browser with WebCrypto (non-extractable P-256 + AES-GCM wrap key in IndexedDB).
3. op-sqlite with SQLCipher opens an encrypted DB whose key is wrapped by the hardware key.
4. `REPORT.md`: per platform what worked, signature format (DER vs raw r||s), latency, failure
   modes, and for each of D3, D7, D13 "confirmed" or a concrete amendment.
5. The human runs it on the physical devices; the executor prepares code and the report draft.

## Acceptance criteria

- [ ] `REPORT.md` covers iPhone, an Android device with StrongBox, and one browser
- [ ] `REPORT.md` states confirmed / amend for D3, D7 and D13
- [ ] Spike code passes `pnpm lint` (keep it TypeScript strict, no `console.*`) or is excluded by
      not being `.ts`/`.js` the lint config picks up
- [ ] `scripts/ai/gate.sh tasks/P1a-01-hardware-key-spike.md` passes

## Out of scope

- Production keystore packages (Phase 4)
- Changing `docs/` — amendments go in the report; a
  spec ticket applies them

## Open questions

Needs the human with physical devices. The timebox ends the spike even if a platform
fails; a failure is a result to report.

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1a).
