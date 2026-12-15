---
id: P0-00
title: Short imperative title
phase: 0
status: todo
size: S
risk: low
tier: C
human_review: optional
depends_on: []
allowed_paths:
  - path/to/area/*
allow_protected: []
verify:
  - pnpm -F @moneta/<pkg> test
max_diff_lines: 400
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

One or two sentences: what exists when this ticket is done, and why it matters.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/<spec>.md` § <section>
- `<existing file to follow as a pattern>`

## Requirements

- Concrete, numbered where order matters. Name files, functions, endpoints, types.

## Acceptance criteria

- [ ] Testable statement — and the test that proves it
- [ ] Unit tests for every new export, failure paths included
- [ ] The e2e flow test covers the new step (or: no flow touched)
- [ ] `scripts/ai/gate.sh tasks/<this file>` passes

## Out of scope

- What the executor must NOT do here, even if it seems helpful.

## Open questions

_None._

## Log

### YYYY-MM-DD — <agent> — Planner

Created.
