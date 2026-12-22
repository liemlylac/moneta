# Identity and authentication (v2)

How users are named, found and authenticated, and how a client finds a server. Key formats live in
[`crypto-spec.md`](crypto-spec.md); rationale in [`architecture.md`](architecture.md).

## Discovery and self-hosting

D9. Self-hosting is a first-class target: any client build works against any compatible server.

- The user types a domain (`example.com`). The client fetches
  `https://example.com/.well-known/moneta/server`:

  ```jsonc
  {
    "serverName": "example.com",
    "apiBase": "https://moneta.example.com", // may differ: delegation
    "versions": ["v1"],
    "capabilities": ["sso.google", "sso.apple", "chat", "history.from_join"],
    "registration": {
      "enabled": true,
      "requiresToken": false,
      "requiresEmailVerification": true,
      "captcha": { "provider": "turnstile", "siteKey": "…" },
    },
    "terms": { "required": true, "documents": [{ "name": "Terms", "url": "https://…" }] },
    "serverKey": "ed25519:<43 chars>",
  }
  ```

  Fields: [§ Discovery document](#discovery-document).

- **Versioned API** under `/_moneta/client/v1/…`. A client refuses a server outside its supported
  range with a clear message; it supports the current and the previous API version.
  `capabilities` let clients adapt to older servers.
- **Server key** (Ed25519), generated at first start, published in discovery. The client pins it on
  first use (TOFU) and warns on change. It also signs future federation requests (RFC 9421).
- **Registration** is switched with `registration.enabled` and `registration.requires_token`
  (closed / invite only / open), with tokens managed by the admin CLI
  ([`configuration.md`](configuration.md#registration)).
- **`server_name` is permanent.** It is inside every user ID, signature and handle claim. To move
  hosts, keep `server_name`, change `public_base_url`; discovery on `server_name` delegates
  ([`server.md`](server.md#configuration)).
- **The API server never serves code that touches E2EE keys.** A web client served by the server it
  must protect against defeats E2EE. The web client is a static build on its own origin (official,
  or self-hosted separately); native apps are the recommended clients. The only HTML the server
  serves is login / SSO pages.
- Clients default to the public instance (`moneta.liemlylac.com`, provisional); "use another server"
  is one tap away. The default comes from client configuration, never from code.

### Discovery document

JSON forms per [crypto-spec § JSON forms](crypto-spec.md#json-forms), camelCase keys:

| Key            | Form                                                                                                                                                                                                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `serverName`   | `server_name`                                                                                                                                                                                                                                                             |
| `apiBase`      | An `https://` URL; a client refuses any other scheme with a clear message                                                                                                                                                                                                 |
| `versions`     | List of `v<N>` (`^v[1-9][0-9]*$`), the API versions served                                                                                                                                                                                                                |
| `capabilities` | List of strings from the registry below; clients ignore unknown capabilities                                                                                                                                                                                              |
| `registration` | `{ enabled, requiresToken, requiresEmailVerification, captcha }`, booleans from [`configuration.md`](configuration.md#registration); `captcha` = `{ provider, siteKey? }`, `provider` `none` \| `hcaptcha` \| `turnstile` \| `recaptcha`, `siteKey` present unless `none` |
| `terms`        | `{ required, documents: [{ name, url }] }` from [`configuration.md § terms`](configuration.md#terms) (`require_at_registration`, `documents`)                                                                                                                             |
| `serverKey`    | `ed25519:` + base64url of the 32-byte public key; a change for a known `server_name` is W7 ([client-verification](client-verification.md#warning-catalogue))                                                                                                              |

| Capability          | Meaning                                          |
| ------------------- | ------------------------------------------------ |
| `sso.google`        | Google sign-in is configured                     |
| `sso.apple`         | Apple sign-in is configured                      |
| `chat`              | `chat` spaces and the `messages` role are served |
| `history.from_join` | From-join history visibility is supported (D18)  |

The top level is open: other keys (from `server.discovery_extra`, which cannot override the keys
above) are ignored by clients.

## Identity

D14.

- **`user_id`**: 128-bit random, generated by the server at registration, immutable, rendered
  `u_<base32>`. Globally a user is `(user_id, server_name)`. Every key, device cert, membership,
  signature and contact references `user_id` — never the username or email.
- **Email** is a private login identifier only: never searchable, never shown to other users. Stored
  for lookup as `email_hash` plus the address for mail delivery.
- **Username** (optional, changeable, unique per server), shown as `@johndoe:server.com`:
  - normalised: NFKC, lowercase, `[a-z0-9._-]`, 3–32 characters; reserved names blocked;
  - a released username cannot be claimed by someone else for 30 days;
  - signed by the user's UMK as a **handle claim** ([crypto-spec](crypto-spec.md#handle-claims-and-pinning)).
- **Lookup**: `@johndoe:server.com` → the client asks `server.com` (Phase 11: through its own server)
  → `{ user_id, UMK_pub, UEK_pub, device certs, handle_claim }`. Exact match only, no prefix search,
  no listing, rate-limited.
- **Discoverability = having a username.** No username → nobody can find you. Removing it makes you
  undiscoverable again; existing contacts are unaffected (they pin `user_id`).
- **Invite link / QR** for people without a username and for in-person adding:
  `moneta://u/<user_id>@<server_name>#<UMK fingerprint>` with a single-use or expiring token; the
  fingerprint verifies the key at the same time.
- **Pinning and verification**: contacts pin `(user_id, UMK)` on first use; a changed UMK shows a
  blocking warning; SAS or QR verification marks the contact verified. A key-transparency log is a
  possible later step.
- **Display name and avatar**: an E2EE profile record readable by contacts and co-members (Phase 8);
  until then only the username is visible.

### Contacts

- Anyone who finds you by username (or holds your invite) can send a **contact request**
  (rate-limited). It carries no note in v1: free text from a stranger would be content, and its
  authenticity would rest on a first-use UMK the server supplied. You accept or ignore. A note can
  come later behind a capability, signed by the sender's UMK.
- A request is server-mediated (the server sees who asked whom); the accepted contact list itself is
  stored E2EE in your `personal` space, one `contact` record per contact:
  `{ kind: "contact", userId, serverName, umkPub, verified, pinnedAt }` (`umkPub` 32 bytes,
  `verified` boolean, `pinnedAt` a `time`).
- Only accepted contacts can open a DM with you or invite you to a wallet.
- **Block**: enforced by the server for delivery (requests, invites, messages).

## Login

D2, D12.

### Email + password (OPAQUE)

Native screens in the app. OPAQUE (RFC 9807) means the server never sees the password. The password
only authenticates; it never touches an encryption key ([crypto-spec](crypto-spec.md#password)).

- Fallback if OPAQUE proves impractical on React Native: Argon2id on the server over TLS — acceptable
  only because no key depends on the password.
- **Client identity.** The login OPAQUE registration uses `login:<canonical email>` as client
  identity (canonical email: NFKC, trimmed, lowercased); its credential identifier is `user_id`,
  held server-side only and found through `email_hash`. A fresh device therefore logs in knowing
  only its email, and login start never returns a `user_id` for an email: the server returns
  `userId` in the login finish answer only, and answers an unknown email with a fake OPAQUE
  response, so the email ↔ `user_id` link stays unavailable to anyone who merely knows an email
  (the email is private, the `user_id` public through username lookup). Changing the email
  re-registers OPAQUE with the password. The email enters only the OPAQUE transcript, never a key,
  signature or membership (INVARIANT #15). SSO accounts are unaffected. The escrow registration
  keeps `escrow:<user_id>` ([crypto-spec § Recovery-key escrow](crypto-spec.md#recovery-key-escrow-on-by-default)),
  which the client knows after login.
- Email verification needs SMTP; a self-hoster may turn it off.
- Forgot password = reset by email; keys are untouched, data is not lost.

### SSO

v1 providers: **Google** and **Apple**. Generic OIDC (Keycloak, Authentik, …) later, on the browser
path. SSO accounts have no password. The server fetches provider keys and endpoints only from
hosts on its `outbound.sso` allow-list ([`server.md`](server.md#outbound-requests)).

**Native (iOS / Android)** — Sign in with Apple (`ASAuthorizationAppleIDProvider`) and Google
(Credential Manager) return an ID token for the **official app's** client ID. Any Moneta server,
self-hosted included, verifies it against Apple's / Google's public keys without its own developer
account. Because every server accepts the same client ID, the token is bound to one server and one
device:

```
nonce = SHA-256( lp(server_name, dpop_jkt, random_32) )
```

The server checks `aud` = the configured official client ID, signature, expiry, and that the nonce
matches **its own** `server_name` and the request's DPoP key. A token captured by one server is
useless at another.

**Browser (web, desktop)** — the server is the OIDC client:

1. The client opens `https://<api_base>/_moneta/client/v1/sso/<provider>/start` with PKCE.
2. The server runs OIDC with Google / Apple using **its own** client credentials (self-hosters
   register their own; Apple requires a paid developer account for this path).
3. The server redirects to the client (`moneta://sso?code=…` or the web origin); the client
   exchanges code + PKCE verifier + DPoP proof for tokens.

Rules:

- Linking SSO to an existing email account only from inside a logged-in session. **No auto-link on a
  matching email** — that is an account-takeover path on servers with weak IdPs.
- iOS: offering third-party login triggers App Store guideline 4.8 (Login Services) — check the
  current wording before release.

### Passkeys

Not in the native app in v1: iOS only allows passkeys for domains in the app's associated domains at
build time, and a self-hosted domain cannot be listed. The web client may add WebAuthn later.

### After login: getting the keys

Login gives a session, not keys. Keys come from device link, the escrow password, or the recovery key
([crypto-spec § Recovery](crypto-spec.md#recovery)). Registration order: account → recovery key
shown and confirmed → escrow password set → keys uploaded (UMK/UEK public, device cert, backup blob).

### Sessions without a device certificate

Between registration or login and the upload of the first device certificate, a session has a DPoP
key but no certificate in the key directory. Such a session may call only:

- its own device-certificate upload;
- escrow registration and check;
- the to-device inbox for its own user (it carries the device-link channel);
- backup-blob download and a read of its own key-directory entry (both needed for recovery-key and
  escrow restore; the blob is useless without the recovery key, or the escrow password plus
  `pepper`);
- logout.

It may upload the UMK, UEK binding and backup blob only while the account has no UMK yet (first
registration). Once a UMK exists, the user's keys change only through a `umk_rotation` signed by the
old and the new UMK, and a backup-blob put needs a session with a certified device. Everything else,
the devices list included (a stolen password on a fresh machine must not learn the device set),
answers `forbidden` with code `device_not_registered`.

A client treats `device_not_registered` as "finish key setup first", never as a login failure. This
is access control the server enforces; no client decision rests on it, and every key a client uses
is verified against the UMK it pins (INVARIANTS #12, #13).

## DPoP

D8. Every authenticated call carries a DPoP proof (RFC 9449) signed by the device's hardware `DSK`.

- **Access token**: JWT, 10 minutes, `cnf.jkt` = thumbprint of the device's `DSK`.
- **Refresh token**: opaque, bound to the same `jkt`, rotated on every use, with reuse detection
  (reuse revokes the whole token family).
- The server issues `DPoP-Nonce`; a `jti` replay cache lives in Redis.
- **Revoking a device** = the server rejects its `jkt` immediately, on requests and on open sockets.
- **WebSocket**: browsers cannot set headers, so the client gets a 30-second single-use ticket from a
  DPoP-authenticated `POST` (`generic` role), then opens the socket (`realtime` role) with it.

## Devices

- Each device has a `device_id`, a `DSK`, a device certificate signed by the UMK and a
  `security_level` (`strongbox`, `secure-enclave`, `tee`, `os-keychain`, `software`).
- The device list shows every device with its security level and last activity; any device can
  revoke another, which also removes its certificate from the key directory.
- **At most 5 active devices per user.** A client refuses to sign a sixth device certificate until
  one is revoked; the server rejects registering a sixth active device.
- A new device certificate on the user's own account shows a banner on every other device of that
  user, with one tap to revoke it as compromised
  ([client-verification W8](client-verification.md#warning-catalogue)).
- Revocation is also a UMK-signed `device_revocation` record, so a server cannot keep a revoked
  device alive. The user picks **retired** (sold, wiped)
  or **compromised** (lost unlocked, stolen); compromised rotates `UMK`/`UEK`, issues a new recovery
  key and starts new epochs ([crypto-spec § Device revocation](crypto-spec.md#device-revocation)).

## Attestation

D11. Attestation is never a gate on a self-hostable server: Play Integrity verdicts can only be
decrypted with the app publisher's Google Cloud keys.

- Optional later: Android Key Attestation (offline chain to Google roots) and iOS App Attest, used
  only to **display** "hardware-backed" on a device.
- Exception: the **public instance** is run by the publisher, so it may use App Attest / Play
  Integrity as one anti-spam signal at registration — never on sync, never as the only gate. Web
  and de-Googled clients must still be able to register (slower path or an invite).
