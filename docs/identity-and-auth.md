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
  - a released username has a [cooldown](configuration.md#usernames) before someone else can claim it;
  - signed by the user's UMK as a **handle claim** ([crypto-spec](crypto-spec.md#handle-claims-and-pinning)).
- **Lookup**: `@johndoe:server.com` → the client asks `server.com` (Phase 11: through its own server)
  → the signed directory and handle claim of [`users.lookup`](client-api.md#users). Exact match only, no prefix search,
  no listing, rate-limited.
- **Discoverability = having a username.** No username → nobody can find you. Removing it makes you
  undiscoverable again; existing contacts are unaffected (they pin `user_id`).
- **Invite link / QR** for people without a username and for in-person adding. It carries a
  invite token and the UMK fingerprint, which verifies the key at the same time.
  Form, token rules and checks: [client API § Users](client-api.md#users).
- **Pinning and verification**: contacts pin `(user_id, UMK)` on first use; a changed UMK shows the
  warning [W1 or W1b](client-verification.md#warning-catalogue); SAS or QR verification marks the
  contact verified. A key-transparency log is a possible later step.
- **Display name and avatar**: an E2EE profile record readable by contacts and co-members (Phase 8);
  until then only the username is visible.

### Contacts

- Anyone who finds you by username (or holds your invite) can send a **contact request**
  (rate-limited). It carries no note in v1: free text from a stranger would be content, and its
  authenticity would rest on a first-use UMK the server supplied. You accept or ignore. A note can
  come later behind a capability, signed by the sender's UMK.
- A request is server-mediated (the server sees who asked whom); your contact list itself is
  stored E2EE in your `personal` space, one `contact` record per contact:
  `{ kind: "contact", userId, serverName, umkPub, verified, pinnedAt }` (`umkPub` 32 bytes,
  `verified` boolean, `pinnedAt` a `time`). Your own confirmation writes a record, never a server answer
  ([client API § Contacts](client-api.md#contacts)).
- A user can open a DM with you or invite you to a wallet only with the server's delivery
  permission, which acceptance starts ([client API § Contacts](client-api.md#contacts)).
- **Block**: enforced by the server ([client API § Contacts](client-api.md#contacts)).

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
shown and confirmed → [first upload](#sessions-without-a-device-certificate) → escrow password set.
Escrow setup needs a certified device, so a crash before it leaves no escrow; the device offers the
setup again and asks for the recovery key.

### Sessions without a device certificate

A **provisional session** is a login or registration whose DPoP key has no certificate yet
(INVARIANT #12). The server accepts only these calls from it and refuses every other one:

- refresh its tokens, and log out;
- upload its first certificate, or, on an account with no UMK, the first upload;
- download the backup blob;
- read its own public keys;
- use its own to-device inbox: read and delete only what is addressed to it, and send only to
  devices of its own user;
- run the escrow check ([crypto-spec § Recovery-key
  escrow](crypto-spec.md#recovery-key-escrow-on-by-default));
- after a `device_limit_reached` refusal, deactivate one device ([below](#at-the-device-cap)).

Clients accept no record and no signed object signed by its key until it is certified. The first
certificate is signed by the UMK, so it is accepted.

A provisional session ends 1 hour after its login, and at every password change or reset. The user
then logs in again.

**First certificate.** Once the session supplies `user_id`, the client can
[derive the device ID](crypto-spec.md#device-id) from the existing proof key. The server
accepts the certificate only if it verifies under the account's current UMK,
names this user and this server, carries this session's DPoP key as `dsk_pub`, neither its
`device_id` nor its key was revoked or deactivated, and neither is registered already (the identical
repeat below excepted). The session is then an ordinary one. A revoked or deactivated key is refused
outright; it never gets a provisional session.

**First upload.** UMK public key, UEK public key with its UMK signature, backup blob and first
certificate go in one call, stored all or nothing. It is refused once the account has a UMK, so a
provisional session never replaces a UMK, UEK or backup blob. A repeat identical to what was stored
succeeds, for this call and for the first certificate.

**Own public keys.** The read returns the UMK public key, the UEK public key with its signature and
the `umk_rotation`s: no devices and no revocations. It has a shape of its own, not that of a key
directory, so a client never takes it for one and it never raises W2.

**What the client does.**

1. It creates a UMK only if the read reports none and it holds no escrow cloud value for this user.
   After a login (not a registration) it first tells the user that the account has no keys and asks.
   With a cloud value and no UMK it stops and reports a server error.
2. Otherwise it gets `UMK` and `UEK` through [crypto-spec § Recovery](crypto-spec.md#recovery). If
   the read reports a `UMK` or `UEK` other than theirs, it uploads nothing and says that the
   server's keys do not match.
3. It stores the keys ([crypto-spec § Keys at rest](crypto-spec.md#keys-at-rest-on-the-client)) and
   the signed certificate (for a first upload, also the backup blob) **before** it uploads, and a
   retry repeats those bytes.

After a crash the client repeats from the login with the keys it stored. Without them it gets them
again; on an account still without a UMK it starts over with a new recovery key and says that an
earlier one opens nothing. Keys stored for a first upload that was never accepted are discarded when
the account has another UMK; the client then restores as a new device.

#### At the device cap

A certificate for this session's key that passes every check above proves possession of the UMK. If
the configured device cap is reached, the server refuses it with `device_limit_reached`. Only this
refusal carries the active devices' certificates and last activity before certification.

1. The client offers only devices whose certificate verifies under its UMK. The user picks one, and
   _retired_ or _compromised_; the client stores that choice.
2. The session deactivates that device and retries. Each refusal allows one deactivation.
3. Deactivation is not revocation: the server rejects that key and frees the slot, and the
   certificate stays in the key directory, so the device's records still verify.
4. Once certified, the client pulls every space of the user in full, then writes the signed
   `device_revocation` with those cutoffs
   ([crypto-spec § Device revocation](crypto-spec.md#device-revocation)); _compromised_ runs that
   whole procedure. A W5 caused only by stubs on top of that device does not hold it back, since the
   revocation clears it. While a space is otherwise incomplete (W5) or holds a rejected record, the
   client writes none yet, says that the device is not revoked (and, for _compromised_, that the keys
   are unchanged), and offers to revoke anyway, naming the spaces where later records of that device
   would be lost. Never before the pull: a space missing from the cutoffs voids all the device's
   records there.

A certified device that sees a deactivated device with no revocation offers to revoke it.

## DPoP

D8. Every authenticated call carries a DPoP proof (RFC 9449) signed by the device's hardware `DSK`.

- **Access token**: JWT, 10 minutes, `cnf.jkt` = thumbprint of the device's `DSK`.
- **Refresh token**: opaque, bound to the same `jkt`, rotated on every use, with reuse detection
  (reuse revokes the whole token family).
- The server issues `DPoP-Nonce`; a `jti` replay cache lives in Redis.
- **Revoking a device** = the server rejects its `jkt` immediately, on requests and on open sockets.
- **WebSocket**: browsers cannot set headers, so the client gets a single-use ticket from a
  DPoP-authenticated `POST` (`generic` role), then opens the socket (`realtime` role) with it
  ([client API § Realtime](client-api.md#realtime)).

## Devices

- Each device has a `device_id`, a `DSK`, a device certificate signed by the UMK and a
  `security_level` (`strongbox`, `secure-enclave`, `tee`, `os-keychain`, `software`).
- The device list shows every device with its security level and last activity; any device can
  revoke another, which frees its slot. Until UMK rotation the certificate stays in the key directory beside the
  revocation, so records up to the cutoffs still verify.
- **At most 5 active devices per user.** A client that sees five refuses to sign a sixth device
  certificate until one is revoked. The server applies the configured cap, which may be lower. A device
  that restores cannot see them: [§ At the device cap](#at-the-device-cap).
- A new device certificate on the user's own account shows a banner on every other device of that
  user, with one tap to revoke it as compromised
  ([client-verification W8](client-verification.md#warning-catalogue)).
- Revocation is also a UMK-signed `device_revocation` record, so a server cannot keep a revoked
  device alive. The user picks **retired** (sold, wiped)
  or **compromised** (lost unlocked, stolen); compromised rotates `UMK`/`UEK`, issues a new recovery
  key and starts new epochs ([crypto-spec § Device revocation](crypto-spec.md#device-revocation)).

### Other own devices after compromise

Keep local evidence when linking again to a trusted updated device or restoring the new
recovery backup. Check that the restored UMK and UEK public keys match the accepted rotation
and the new UMK's signed UEK binding. If missing or inconsistent, stop setup, report the
key mismatch and upload nothing. A reissued certificate alone transfers no secrets.

Suppose only the returning device admitted a genuine revocation before going offline. Its
local cutoff still applies and omission from the directory raises W2. Show it to the user
for confirmation before re-signing and publishing under the current UMK with bounded history
([After a rotation](crypto-spec.md#after-a-rotation)). If an unrestricted certificate already
escaped under that UMK, rotate again and issue only bounded history under the next key.
Readers still on the intermediate key can be shown that unrestricted certificate alone.

## Attestation

D11. Attestation is never a gate on a self-hostable server: Play Integrity verdicts can only be
decrypted with the app publisher's Google Cloud keys.

- Optional later: Android Key Attestation (offline chain to Google roots) and iOS App Attest, used
  only to **display** "hardware-backed" on a device.
- Exception: the **public instance** is run by the publisher, so it may use App Attest / Play
  Integrity as one anti-spam signal at registration — never on sync, never as the only gate. Web
  and de-Googled clients must still be able to register (slower path or an invite).
