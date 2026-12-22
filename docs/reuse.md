# Reusing open-source code

Do not rewrite what a maintained open-source project already does well. Decided by the human on
2026-12-22.

## Rules

1. **A complete feature → install the library.** Pin it through the lockfile and wrap it behind our
   own interface where a spec or a port already defines one.
2. **A small piece of logic → copy the code.** Only from a permissive licence (MIT, ISC, BSD,
   Apache-2.0). Keep the original copyright and licence text next to the code, and name the
   repository, file and commit it came from. Apache-2.0 also needs its `NOTICE`, if any, and a note
   that the file was changed. Copy the tests that cover it too.
3. **Code we may not copy (AGPL, GPL, no licence) → use it as a reference only.** Take the idea and
   the approach, then write our own implementation. No copied or line-by-line translated code. Name
   the project in the ticket Log.
4. **Write our own** only when nothing fits, and say why in the ticket Log.

Reused code follows the INVARIANTS like any other code. The ones it breaks most often:

- #2: a library that does cryptography (JWT signatures included) is called only from
  `packages/crypto`.
- #6: amounts never pass through a float.
- #26: a library that makes HTTP requests must accept our outbound client, or is not used.

Before adding a dependency, read its source when it is small or little used, and check its licence,
last release and transitive dependencies.

## Chosen libraries

Versions are the latest on 2026-12-22. The ticket that first uses a library installs it and confirms
that it meets the spec; if it does not, the ticket records why and picks another.

| Need                                 | Library                                    | Licence    | Conditions                                                                                              |
| ------------------------------------ | ------------------------------------------ | ---------- | ------------------------------------------------------------------------------------------------------- |
| Boundary validation                  | `zod` 4                                    | MIT        | Installed (P2b-16)                                                                                      |
| OpenAPI from Zod (P2b-15)            | `@asteasolutions/zod-to-openapi` 9         | MIT        | Needs Zod 4                                                                                             |
| JWT and ID-token verification        | `jose` 6                                   | MIT        | Only inside `packages/crypto`; provider keys are fetched by the outbound client                         |
| Browser SSO flow (OIDC, PKCE)        | `openid-client` 6                          | MIT        | Only if its cryptography can stay behind `packages/crypto` and its requests go through the outbound one |
| Rate limits                          | `rate-limiter-flexible` 11                 | ISC        | Only if it can meet the token-bucket semantics of `configuration.md`                                    |
| Blocked IP ranges (P3-26)            | `ipaddr.js` 2                              | MIT        | The built-in range list stays ours                                                                      |
| Connect-time IP check (P3-27)        | `request-filtering-agent` 3 (code to copy) | MIT        | An `http.Agent`, does not work with `fetch`; P3-27 compares it with undici                              |
| Hardware signing key, mobile (P4-04) | `@animo-id/expo-secure-environment`        | Apache-2.0 | Signs with P-256; documents no `wrap` / `unwrap`; very few users, so review its source first            |
| CAPTCHA without a third party        | `altcha-lib` 2                             | MIT        | Phase 10; needs a spec change, since `configuration.md` lists the providers                             |
| CSV / OFX / QIF import (Phase 9)     | parsers of `actualbudget/actual` (copy)    | MIT        | Its OFX parser uses `parseFloat`: replace it with integer parsing                                       |

## References only

| Project                                                                                  | Licence    | Worth reading for                                                     |
| ---------------------------------------------------------------------------------------- | ---------- | --------------------------------------------------------------------- |
| [Evolu](https://github.com/evoluhq/evolu)                                                | MIT        | SQLite in the browser, relay; sharing by a common secret does not fit |
| [secsync](https://github.com/nikgraf/secsync)                                            | Apache-2.0 | Per-client clocks on signed updates; beta, no commits since 2024-09   |
| [ts-mls](https://github.com/LukaJCB/ts-mls)                                              | MIT        | A later MLS upgrade for chat; not audited                             |
| [Mattermost push proxy](https://github.com/mattermost/mattermost-push-proxy)             | Apache-2.0 | `apps/pusher`: token rejection, APNs and FCM handling                 |
| [Ente](https://github.com/ente/ente), [Standard Notes](https://github.com/standardnotes) | AGPL / GPL | E2EE sharing, recovery and web key storage (rule 3: ideas only)       |
| [Etebase server](https://github.com/etesync/server)                                      | AGPL-3.0   | Encrypted collections with members (rule 3: ideas only)               |

HPKE and DPoP stay as they are in `packages/crypto`: HPKE is small and checked against the RFC 9180
vectors, and the `dpop` package signs only with a `CryptoKey`, which a Secure Enclave key is not.
