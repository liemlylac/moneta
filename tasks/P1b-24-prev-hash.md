---
id: P1b-24
title: Per-device hash chain (prev_hash) in the record envelope
phase: 1b
status: done
size: S
risk: high
tier: A
human_review: required
depends_on: [P1b-01]
allowed_paths:
  - AGENTS.md
  - docs/crypto-spec.md
  - docs/sync-protocol.md
  - docs/client-verification.md
  - tasks/P1b-24-prev-hash.md
allow_protected:
  - AGENTS.md
  - docs/crypto-spec.md
  - docs/sync-protocol.md
  - docs/client-verification.md
verify:
  - pnpm format:check
max_diff_lines: 200
roadmap: []
claimed_by: claude
branch: task/P1b-24-prev-hash
attempts: 1
---

## Goal

Each device's records in a space form a hash chain, so forked histories shown to different readers
are detected (the human's decision of 2026-12-15).

## Context

- `docs/crypto-spec.md` § Records, § Integrity against a withholding server, § Envelope

## Requirements

1. `prev_hash` (32 bytes) in the AAD, the envelope, stubs and `records_enc`; `record_hash` =
   SHA-256 of the signed input; zeros at `dev_seq = 1`.
2. Integrity rule: chain mismatch or duplicate `dev_seq` = equivocation (W9); purge floors bound it.
3. INVARIANT #4 lists the new AAD field.

## Acceptance criteria

- [x] Spec, AGENTS.md, sync-protocol and client-verification agree on the field and its checks
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-24-prev-hash.md` passes

## Log

- 2026-12-15: Added `prev_hash` / `record_hash`; rule 3 equivocation check; rule 8 "a sealed record is
  never discarded" so chains have no holes; envelope and stub columns; `records_enc.prev_hash`;
  W9 and a hostile-server test row. Code follows in P1b-25 (records) and P1b-11 (chain accounting).
- 2026-12-15: Merged into `develop` (the human asked for `prev_hash`).
