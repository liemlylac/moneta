---
id: P1b-34
title: Pad ephemeral event plaintext in the spec
phase: 1b
status: in-progress
size: S
risk: high
tier: A
human_review: required
depends_on: [P1b-20]
allowed_paths:
  - docs/crypto-spec.md
  - tasks/P1b-34-ephemeral-padding-spec.md
  - tasks/EDGE-CASES.md
allow_protected:
  - docs/crypto-spec.md
verify:
  - pnpm format:check
max_diff_lines: 60
roadmap: []
claimed_by: Claude Opus 5.5
branch: task/P1b-34-ephemeral-padding-spec
attempts: 0
---

## Goal

`docs/crypto-spec.md` § Ephemeral events pads the event JSON before encryption, so the ciphertext
length no longer tells the server typing from composing or reveals a `recordId`, as
`docs/spaces.md` § Presence, typing and composing already promises. This must land before P1b-35
freezes the ephemeral vector in `vectors-v2.json`.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/crypto-spec.md` § Ephemeral events (~line 686), § Records (the `pad(JSON(inner), 256)` line,
  ~199), § Encodings (`pad`, ~809, and the version-marker table, ~805)
- `docs/spaces.md` § Presence, typing and composing (~lines 132–146)
- `tasks/QUESTIONS.md` § Decided without the human, entry "Ephemeral-event vector — 2026-12-22"

## Requirements

1. In § Ephemeral events change the formula to
   `ciphertext = XChaCha20-Poly1305(K, nonce, pad(JSON(event), 256), AAD)` — the same `pad` as
   records. The AAD and label `moneta:ephemeral:v2` stay unchanged.
2. One short sentence saying why: the server must not tell `typing` from `composing` nor learn
   whether a `recordId` is present (link `spaces.md`).
3. If § Encodings or § Test vectors list what the ephemeral vector covers, make it say the padded
   plaintext is frozen. No other spec change.

## Acceptance criteria

- [ ] The ephemeral formula pads with `pad(…, 256)`; nothing else in the section changes
- [ ] `pnpm format:check` passes
- [ ] `scripts/ai/gate.sh tasks/P1b-34-ephemeral-padding-spec.md` passes

## Out of scope

- Code (P1b-35), the event JSON schema, replay protection for ephemeral events, the wire format.

## Open questions

_None._

## Log

### 2026-12-22 — Claude Opus 5.5 — Planner (autonomous decision)

Created from the P1b-20 round-2 open question (ephemeral vector) — see the decision in
`tasks/QUESTIONS.md`. Analyst A found that the ephemeral formula (`crypto-spec.md:693`) has no
`pad()`, unlike records (`crypto-spec.md:199`), which contradicts `spaces.md:138-139`.
