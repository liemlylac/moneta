---
id: P3-26
title: Outbound allow-list: per-purpose host matcher and policy
phase: 3
status: review
size: S
risk: high
tier: A
human_review: required
depends_on: [P3-20]
allowed_paths:
  - apps/api/package.json
  - pnpm-lock.yaml
  - apps/api/src/outbound/allowlist.ts
  - apps/api/src/outbound/purposes.ts
  - apps/api/src/outbound/ip-ranges.ts
  - apps/api/test/outbound/allowlist.test.ts
  - apps/api/test/outbound/ip-ranges.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/outbound/allowlist.test.ts test/outbound/ip-ranges.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 520
roadmap: []
claimed_by: codex
branch: task/P3-26-outbound-allowlist
attempts: 0
---

## Goal

The pure decision logic of INVARIANT #26: given a purpose and a URL, is the host allowed, and
is an IP address in a blocked range. No network access here; P3-27 builds the client on it.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #20, #26
- `docs/server.md` § Outbound requests (purposes, matching rules, rules applied after the allow-list)
- `docs/configuration.md` § `outbound` (`allow`, `allow_private_networks`, `blocked_ip_ranges`, built-in list)
- `apps/api/src/config/sections/outbound.ts` (P3-17) — the config shape and the built-in blocked ranges
- Research first: compare existing SSRF-guard libraries and server implementations (for example
  `ssrf-req-filter`, `request-filtering-agent`, Synapse's `blacklisted_ip_ranges` / IP-blocklist
  resolver, Go's `x/net` safeweb) for range lists and IPv6 edge cases (IPv4-mapped, NAT64, 6to4);
  record what you adopted and rejected in the Log. Do not add a dependency unless its licence is compatible.

## Requirements

1. `compileAllowList(entries)`: exact host, `*.domain` (does not match the bare domain; matches one
   or more labels), `"*"` (any public host), optional `:port` (default 443). Hosts lowercased and
   IDNA-normalised (A-labels); IP literals never match a name entry; an empty list means the
   purpose is off.
2. `OutboundPolicy` built from `config.outbound`: `purposes` is closed — asking for an undeclared
   purpose throws `UnknownPurposeError`; `check(purpose, url)` returns `{ ok: true, host, port, entry }` (`entry` = the allow-list entry that matched, as configured or derived; P3-27 uses it as the metrics label) or
   `{ ok: false, reason }` with reason in `purpose_disabled | scheme | host_not_allowed | port | credentials_in_url | fragment`.
   Only `https:` URLs without userinfo.
3. `withDerivedHosts(config)` adds provider hosts automatically, as `docs/server.md` § Outbound
   requests and `docs/configuration.md` § `sso` say. `sso`: for native `google` / `apple`
   when enabled, the hosts that serve their token-verification keys (expected
   `www.googleapis.com` and `appleid.apple.com`; the executor confirms each against the vendor's
   documentation and records the source in the Log), and for each `browser_providers[]` entry the
   host of its `issuer` plus the hosts of its endpoint URLs when `discover: false`. `captcha`: the
   host of `registration.captcha.verify_url`, whose per-provider defaults (hCaptcha, Turnstile,
   reCAPTCHA) are a constant table in `purposes.ts`, each with its vendor documentation source in
   the Log. A provider that is disabled adds nothing.
4. `ip-ranges.ts`: `isBlockedAddress(address, extraAllowedCidrs)` over the built-in list (loopback,
   private, link-local, CGNAT 100.64/10, multicast, documentation, unspecified, IPv4-mapped and
   NAT64 forms judged by the embedded IPv4, IPv6 ULA and link-local); `allow_private_networks`
   CIDRs lift the block for that purpose only. Operator ranges extend the list, never shrink it.

## Acceptance criteria

- [x] Matcher table test: exact, wildcard vs bare domain, `"*"`, port, uppercase, punycode vs Unicode, trailing dot, IP literal against a name entry, empty list
- [x] A wildcard match returns the wildcard entry, not the host, as `entry`
- [x] `check` rejects `http:`, `user:pw@host`, fragments, undeclared purposes (throws)
- [x] Range test covers every built-in range at both edges, IPv4-mapped `::ffff:127.0.0.1`, `::1`, `fe80::`, `fc00::`, `64:ff9b::7f00:1`, and a public address on each side of every range
- [x] `allow_private_networks: [10.0.0.0/8]` lets `10.1.2.3` through for that purpose only
- [x] `withDerivedHosts`: Google and Apple native enabled add their key hosts to `sso`; disabled add
      none; a browser provider adds its issuer host; a captcha provider adds its verify host;
      `captcha.provider: none` adds none
- [x] Every function, class and schema this ticket exports has a unit test, failure paths included
- [x] `scripts/ai/gate.sh tasks/P3-26-outbound-allowlist.md` passes

## Out of scope

- Any socket, DNS or HTTP call (P3-27), the path check per purpose (P3-27 adds it with each caller's path)
- Wiring callers: pusher registration, JWKS fetch, captcha

## Open questions

_None. Answered under Decisions._

## Decisions

- **CIDR parser (orchestrator, 2026-12-22): option A.** `ipaddr.js` 2.5.0 (MIT) is a direct dependency
  of `apps/api`; the orchestrator installed it. The two manifest files are in `allowed_paths` for that
  only.
- **Final root dot (orchestrator, 2026-12-22): option B.** Rejected in an allow-list entry; a request
  host with one gets `host_not_allowed`, under `"*"` too. Same strictness as `canonicalHost`.
- **6to4 (orchestrator, 2026-12-22): option A.** `2002::/16` is in the built-in blocklist, with the same
  per-purpose CIDR exception as other IPv6 ranges.
- **Vendor endpoints (orchestrator, 2026-12-22): option A, checked online that day.**
  Google keys `https://www.googleapis.com/oauth2/v3/certs`
  (accounts.google.com/.well-known/openid-configuration); Apple keys
  `https://appleid.apple.com/auth/keys` (appleid.apple.com/.well-known/openid-configuration);
  hCaptcha `https://api.hcaptcha.com/siteverify` (docs.hcaptcha.com); Turnstile
  `https://challenges.cloudflare.com/turnstile/v0/siteverify`
  (developers.cloudflare.com/turnstile/get-started/server-side-validation); reCAPTCHA
  `https://www.google.com/recaptcha/api/siteverify` (developers.google.com/recaptcha/docs/verify).

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a. Tier A / human review: it is the SSRF boundary of the server.

### 2026-12-22 — Claude — Planner (review round 1)

Named the derived provider hosts and required a vendor-documentation source for each.

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Finding 6: `check` also returns the matched allow-list entry, so outbound metrics never label by
the real host.

### 2026-12-22 — Planner

`docs/reuse.md` applies: parse and match addresses with `ipaddr.js` instead of new CIDR code, or say
here why it does not fit. The range list itself stays ours.

### 2026-12-22 — Executor

Blocked before implementation. `ipaddr.js` 2.5.0 exists as a transitive package in the local pnpm
store. `require.resolve('ipaddr.js')` from `apps/api` fails with `MODULE_NOT_FOUND`. The API manifest
and lockfile are outside the allowed paths. The session is offline, and the five first-party
endpoint references required by the ticket could not be verified. No source files or tests were
changed, and no gate attempt was made.

Spec and source readings:

- `AGENTS.md` #20 and #26 and `docs/server.md` § Outbound requests require purpose-specific host
  authorization and a separate connection-time IP check. The matcher defines lowercase and IDNA
  normalization. The trailing-dot test has no specified expected result.
- `docs/configuration.md` §§ `outbound`, `sso` and `registration` define the closed purpose list,
  per-purpose CIDR exceptions, additive operator blocks, and automatic provider hosts.
  `apps/api/src/config/sections/outbound.ts` merges operator ranges with the built-ins and shares
  `canonicalHost` from `sections/server.ts`, which rejects final root dots.
- P3-17's Log confirms that IPv4-mapped addresses and the NAT64 well-known prefix require
  embedded-IPv4 checks. The built-in list and P3-26 requirements leave 6to4 behavior open, while
  the research brief explicitly asks about it.
- `docs/reuse.md` selects MIT-licensed `ipaddr.js` and Moneta's range list. The local package
  metadata confirms the license. The local source has CIDR parsing and unmaps IPv4-mapped
  addresses in `process`. Its NAT64 and 6to4 classifications do not perform embedded-IPv4 checks.

Offline comparison:

- `request-filtering-agent` (from memory, not checked): an MIT HTTP agent that couples address
  filtering to connection setup. The agent interface belongs in the P3-27 comparison because
  P3-26 requires pure policy.
- Synapse (from memory, not checked): current releases use AGPL-3.0 and wrap resolver results
  with configurable IP block and allow lists. That division resembles Moneta's separate IP
  policy. No resolver code or range defaults were selected for reuse.

No external code or range defaults were adopted. The dependency choice comes from
`docs/reuse.md` and the locally inspected package.

### 2026-12-22 — Planner (autonomous decision)

Small questions, decided by the orchestrator alone: see Decisions. The options are in the commit
before this one. Back to in-progress, attempts 0.

### 2026-12-22 — Executor

- Read AGENTS.md #20/#26, server § Outbound requests, configuration §§ outbound/SSO/registration, P3-17's config schemas and Log, P3-27's address-check contract, and reuse.md's CIDR selection. Used installed MIT ipaddr.js and the repo's ranges plus the 6to4 Decision. Vendor sources are the five references verified in Decisions.
- Synapse (from memory, not checked) uses a resolver-level AGPL block/allow policy. request-filtering-agent (from memory, not checked) uses MIT connection-agent filtering. Neither approach supplies this pure host policy. Used the local spec and package source for implementation decisions.
- Kept the config's host syntax, including bare `*` on 443. IP checks remain separate, including for literal hosts. Embedded IPv4 still needs an IPv4 exception even if the outer IPv6 range is allowed. Range tests check blocked neighbors where blocks touch and omit neighbors outside the address space.

Gate against develop failed three times. Fixed test callback lint errors after attempt 1. All 71 new tests, typechecks, lint and formatting passed on attempts 2 and 3. Both runs failed only at the existing API error-envelope test, which gets `listen EPERM` on `127.0.0.1`. The escalation request for loopback access failed before execution.

### 2026-12-22 — Orchestrator

Read the diff and ran the gate against develop outside the Codex sandbox, where the loopback test can
bind `127.0.0.1`: PASS, 436 lines. The three failed attempts were the sandbox's network denial, not the
code, so attempts go back to 0. Acceptance boxes ticked; status review.

### 2026-12-22 — Claude Sonnet 5.6 — Reviewer: APPROVE (c203f99)

No blocker and no INVARIANT break; all checks pass except diff size (456 > 450, ticket Log growth).
Should-fix test gaps: no lookalike-suffix case for `*.domain`; no `URL`-object userinfo case.
Edge cases: some non-public IPv6 forms unblocked; `discover: true` derives only the issuer host.
P3-27 must check IP-literal hosts itself, because Node skips `lookup` for them.

### 2026-12-22 — Claude Opus 5.6 — Orchestrator

Applied the two test gaps and blocked the remaining IPv6 forms (`::/96`, `::ffff:0:0:0/96`,
`5f00::/16`). `max_diff_lines` 450 → 520 for the ticket Log. The rest is EC-183 and P3-27.
