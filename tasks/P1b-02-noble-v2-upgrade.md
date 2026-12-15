---
id: P1b-02
title: Upgrade @noble/* to v2 and @scure/bip39, v1 vectors still green
phase: 1b
status: done
size: S
risk: high
tier: A
human_review: required
depends_on: []
allowed_paths:
  - packages/crypto/package.json
  - packages/crypto/src/*
  - pnpm-lock.yaml
allow_protected:
  - packages/crypto/test/vectors.test.ts
verify:
  - pnpm -F @moneta/crypto test
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 300
roadmap: []
claimed_by: Claude Opus 5.5
branch: task/P1b-02-noble-v2-upgrade
attempts: 0
---

## Goal

v2 code is written against `@noble/*` v2 from its first line. The immutable v1 vectors prove the
upgrade changes no output.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `packages/crypto/src/*` (v1)
- `packages/crypto/test/vectors.test.ts`
- The `@noble/ciphers`, `@noble/curves`, `@noble/hashes` v2 changelogs (import paths, removed APIs)

## Requirements

1. Bump the three `@noble/*` packages to v2 and `@scure/bip39` to its latest.
2. Adjust v1 imports/API calls only as the upgrade requires.

## Acceptance criteria

- [x] `vectors.json` unchanged and every vector passes
- [x] `scenario.test.ts` unchanged and green
- [x] `scripts/ai/gate.sh tasks/P1b-02-noble-v2-upgrade.md` passes

## Out of scope

- Any behaviour change
- Editing tests or vectors

## Open questions

_None._

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).

### 2026-12-14 — Claude Opus 5.5 — Executor

- `@noble/ciphers`, `@noble/curves`, `@noble/hashes` 1 → 2.5.0; `@scure/bip39` 1 → 2.5.0.
- v2 exports only `.js` subpaths, so every import gained `.js`. That includes one line of
  `test/vectors.test.ts` (import path only, no assertion touched); as Planner I listed it in
  `allow_protected` for that reason. `vectors.json` is byte-for-byte unchanged and every vector
  passes, which is the proof the upgrade changes no output.
- v2 no longer accepts strings where bytes are expected: the HKDF `info` labels are now passed
  through `utf8ToBytes()` at the call sites. The exported label constants stay strings.
- Reviewer (different vendor, `risk: high`): confirm the only behavioural edits are the
  `utf8ToBytes(...)` wraps, and that v1 noble's string handling was UTF-8 (it was:
  `kdfInputToBytes` → `utf8ToBytes`), so derived keys are identical — the vectors confirm it.
- Started before Phase 1a is done; see `tasks/QUESTIONS.md` Q1.
- 2026-12-15: Merged into `main`. The human waived the different-vendor review for this ticket (no other vendor available yet).
