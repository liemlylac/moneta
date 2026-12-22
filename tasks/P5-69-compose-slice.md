---
id: P5-69
title: Run the CLI slice against the real Compose server in CI
phase: 5′
status: blocked
size: L
risk: high
tier: A
human_review: required
depends_on: [P5-68, P2b-15, P3-29, P3-38]
allowed_paths:
  - apps/cli/package.json
  - apps/cli/vitest.compose.config.ts
  - apps/cli/test/compose/slice.test.ts
  - apps/cli/test/compose/stack.ts
  - apps/cli/test/compose/moneta.yaml
  - .github/workflows/cli-slice.yml
allow_protected: [.github/workflows/cli-slice.yml]
verify:
  - test -s apps/cli/test/compose/slice.test.ts
  - test -s .github/workflows/cli-slice.yml
  - pnpm -F @moneta/cli test:compose
  - pnpm -F @moneta/cli typecheck
max_diff_lines: 480
roadmap:
  - apps/cli headless client, every slice step through packages/* with the software DeviceKeyStore, runs as a CI integration test against the compose stack
claimed_by:
branch:
attempts: 0
---

## Goal

Run the CLI slice against the real Compose server in CI.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5′ and Phase 6
- `docs/architecture.md` § Components and Decision index
- `docs/identity-and-auth.md` § DPoP and Devices
- `docs/identity-and-auth.md` § Login and After login
- `.github/workflows/ci.yml` and `docker-compose.yml`
- Read the contracts and Logs of `P5-68`, `P2b-15`, `P3-29`, `P3-38` before starting.

## Requirements

1. After real Phase 3 slice tickets exist, add a separate test:compose project and CI workflow.
2. Launch the actual all-role API, Postgres and Redis with isolated YAML and local software issuer fixtures.
3. Wait for health, run the script on both configured domains with fresh data, propagate failure, then tear down even on failure.
4. Keep default gate tests independent of Docker.
5. Use a separate Vitest include for test/compose and verify P5-01 excludes this directory from normal discovery.
6. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
7. Tick only the listed ROADMAP item once all its software criteria pass. Leave other boxes unchanged.
8. Keep the existing default CI job and unit gate independent of Compose. Use only the verified v1 endpoints from `spec/client-api.v1.openapi.json`. Require build, health, scenario and cleanup steps in the workflow.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `@moneta/sync-core`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`, `vite`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Verify the real server and shared client complete every P5-68 assertion, including denial of token replay.
- [ ] Fail against a missing server or bad domain.
- [ ] No mocked Moneta endpoints, log dumps or hosted credentials.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Run the CLI as a separate process against the real Compose API. Include success and failure paths in the new Compose suite.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-69-compose-slice.md` passes.

## Out of scope

- Physical devices, hardware keys, production credentials and styled UI.
- No changes to existing tests, specs or frozen vectors.

## Open questions

P5-69 needs the as-yet unticketed v2 Phase 3 slice handlers and stack. Add the real IDs for 3c including SSO and escrow, 3d including handles and contacts, 3e, 3f including outbox, required realtime and replay controls, and 3j when planned. Require working local TLS discovery and a test issuer. P3-29 and P3-38 cover discovery and storage only. P3-01 through P3-15 were superseded.

## Log

### 2026-12-22 — Moneta — Planner

Owns the listed ROADMAP completion check after the component tickets land.
