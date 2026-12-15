---
id: P1b-22
title: Client verification model and warning catalogue
phase: 1b
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P1b-01]
allowed_paths:
  - docs/*
  - ROADMAP.md
  - tasks/P1b-22-client-verification-model.md
  - tasks/QUESTIONS.md
allow_protected:
  - docs/architecture.md
  - docs/client-verification.md
  - docs/crypto-spec.md
  - docs/identity-and-auth.md
  - docs/server.md
  - docs/spaces.md
  - docs/sync-protocol.md
verify:
  - pnpm format:check
max_diff_lines: 600
roadmap: []
claimed_by: claude
branch: task/P1b-22-client-verification-model
attempts: 0
---

## Goal

One document says what a client takes from the server, how it verifies each item, and what the user
sees when a check fails, so the server stays a store and relay that clients never have to trust
(the model Matrix clients use against their homeserver).

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always), especially #9, #10, #12, #13
- `docs/architecture.md` § Threat model
- `docs/crypto-spec.md` § Records, § Integrity against a withholding server, § Device revocation
- `docs/sync-protocol.md` § Pull, § Client storage
- `docs/spaces.md` § Spaces, § History visibility

## Requirements

1. New `docs/client-verification.md`: principle, inventory of server-supplied data with its verifier,
   verification pipeline and record states, warning catalogue with severity, hostile-server tests.
2. Close the gaps found in review:
   - a record that fails verification must not stall sync nor overwrite a verified row;
   - membership comes only from signed records, the server's member list is a routing hint;
   - server-asserted values (presence, `updated_at`, ephemeral `from_device_id`, push) are labelled;
   - a new device on the user's own account alerts the other devices.
3. Link it from the other docs; add the hostile-server test suite to ROADMAP.

## Acceptance criteria

- [ ] `docs/client-verification.md` exists and is in the architecture document map
- [ ] `sync-protocol.md` pull flow and client storage match it
- [ ] `pnpm format:check` passes

## Log

- 2026-12-15: Review of the docs against "the server is a store and relay; clients verify and warn"
  found: a record failing verification stalled sync (`last_seq` advanced only on success) and was
  written into `records_enc` before verification, so a forged version could replace a verified row;
  membership could be read from the server's list; no rule for server-asserted values; no alert for
  a new device on the user's own account; warnings scattered with no severities. Added
  `docs/client-verification.md` (inventory, pipeline with record states, warning catalogue W1–W12,
  hostile-server tests), `records_enc.state` + `records_rejected` in `sync-protocol.md`, a
  "What the server is trusted for" section in `server.md`, and ROADMAP items in Phases 5, 5′ and 7.
  Open: Q13 (chat `sentAt`), Q14 (INVARIANT #27), Q15 (severities).
- 2026-12-15: Merged into `develop` with the human's OK.
