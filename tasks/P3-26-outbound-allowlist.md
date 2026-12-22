---
id: P3-26
title: Outbound allow-list: per-purpose host matcher and policy
phase: 3
status: blocked
size: S
risk: high
tier: A
human_review: required
depends_on: [P3-20]
allowed_paths:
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
max_diff_lines: 450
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

- [ ] Matcher table test: exact, wildcard vs bare domain, `"*"`, port, uppercase, punycode vs Unicode, trailing dot, IP literal against a name entry, empty list
- [ ] A wildcard match returns the wildcard entry, not the host, as `entry`
- [ ] `check` rejects `http:`, `user:pw@host`, fragments, undeclared purposes (throws)
- [ ] Range test covers every built-in range at both edges, IPv4-mapped `::ffff:127.0.0.1`, `::1`, `fe80::`, `fc00::`, `64:ff9b::7f00:1`, and a public address on each side of every range
- [ ] `allow_private_networks: [10.0.0.0/8]` lets `10.1.2.3` through for that purpose only
- [ ] `withDerivedHosts`: Google and Apple native enabled add their key hosts to `sso`; disabled add
      none; a browser provider adds its issuer host; a captcha provider adds its verify host;
      `captcha.provider: none` adds none
- [ ] Every function, class and schema this ticket exports has a unit test, failure paths included
- [ ] `scripts/ai/gate.sh tasks/P3-26-outbound-allowlist.md` passes

## Out of scope

- Any socket, DNS or HTTP call (P3-27), the path check per purpose (P3-27 adds it with each caller's path)
- Wiring callers: pusher registration, JWKS fetch, captcha

## Open questions

1. How should the API acquire the approved CIDR parser?
   - (A) “Allow P3-26 to edit `apps/api/package.json` and `pnpm-lock.yaml` and declare
     `ipaddr.js` 2.5.0 as a direct API runtime dependency using the local pnpm store.”
   - (B) “Add the direct API runtime dependency in a prerequisite ticket. Resume P3-26 when
     `ipaddr.js` resolves from `apps/api`, with P3-26's implementation scope unchanged.”
2. How should an outbound allow-list handle a DNS name with a final root dot?
   - (A) “Accept one final root dot in outbound DNS entries and request hosts. Strip it from
     both before matching. Reject empty interior labels. Keep `server_name` validation as-is.”
   - (B) “Reject a final root dot in outbound entries at config validation. Return
     `host_not_allowed` for an HTTPS request host with a final root dot, including under `*`.”
3. How should the range policy treat 6to4?
   - (A) “Add `2002::/16` to the built-in blocklist. Use the same per-purpose CIDR
     exception mechanism as for other built-in IPv6 ranges.”
   - (B) “For `2002::/16`, check the embedded IPv4 address using the IPv4 blocklist and
     the purpose's CIDR exceptions. Continue to apply operator IPv6 blocks to the outer address.”
4. How should the vendor endpoints be confirmed?
   - (A) “Resume provider-default implementation in a session that can verify the Google
     and Apple key endpoints and the three CAPTCHA verification endpoints in first-party docs.”
   - (B) “Supply first-party excerpts or saved documents for all five endpoints in the
     workspace. Record the original sources in the Log after checking those documents.”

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
