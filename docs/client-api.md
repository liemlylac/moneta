# Client API catalogue (v1)

## Conventions

All paths below are relative to `/_moneta/client/v1`. Role and registry ID are given for each
endpoint. Path parameters use braces. A request with no fields has no body or query. Success is
HTTP 200 with the listed JSON object (including `{}`), unless a different status is listed.

Use the canonical [crypto-spec JSON forms](crypto-spec.md#json-forms). `?` means an omitted optional
key. Request objects and queries are closed. Response objects strip unknown fields, and signed
objects stay closed, including when nested in a response. Errors use the
[sync error envelope and statuses](sync-protocol.md#errors). All endpoints can return
`malformed_request`, `rate_limited` and `disabled`. Each DPoP endpoint can also return
`unauthorized` for invalid credentials or proofs and `forbidden` for insufficient session scope.
Additional endpoint errors are listed below.

`DPoP` denotes registry auth `dpop`. Send the RFC 9449 proof in `DPoP`; session calls also send
`Authorization: DPoP <accessToken>`, with a matching proof `ath`. A proof-only call authenticates its
key without an access token. A nonce challenge is HTTP 401 `use_dpop_nonce` (retryable) with
`DPoP-Nonce`; retry with that nonce and a fresh proof. Registry auth `none` requires no DPoP.
A session must be certified unless the endpoint explicitly permits a provisional session. A
provisional session has the [closed scope and lifetime](identity-and-auth.md#sessions-without-a-device-certificate)
defined for its own key. The client checks that a new session belongs to the server and key it chose
and checks certification separately before accepting any signed object.

`Session` is `{ userId, accessToken, refreshToken, expiresIn, provisional }`: the tokens are a JWT
and a nonempty opaque string respectively, `expiresIn` is a positive integer in seconds, and
`provisional` is a boolean. The JWT's `cnf.jkt` binds it to the proof key. Token values, OPAQUE
messages, mail codes and private material never enter logs. Login and recovery secrets are entered
locally. The API transports OPAQUE protocol messages and sealed blobs.

OPAQUE fields are canonical base64url of these exact byte lengths:

| Field                  | Bytes |
| ---------------------- | ----- |
| `registrationRequest`  | 32    |
| `registrationResponse` | 64    |
| `registrationRecord`   | 192   |
| `loginRequest`         | 96    |
| `loginResponse`        | 320   |
| `loginFinish`          | 64    |

`flowId` is a server-issued opaque nonempty string. The server keeps exchange state, binds it to
the purpose, initiating proof key and session where present, and refuses stale, mismatched or used
state. Other opaque tokens and codes below are nonempty strings. The server is trusted for session
issuance, mail delivery, provider checks, rate limits and relay availability
([server trust](server.md#what-the-server-is-trusted-for)). Those checks convey no trust in E2EE keys.

## Auth

Role `generic`. Start and finish share the canonical email identity and server-side credential
identifier in [Login](identity-and-auth.md#email--password-opaque).

| ID                            | Method and path                       | Auth                                            | Request                                                                             | Response                                                                | Additional errors                                                                                 |
| ----------------------------- | ------------------------------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `auth.registerStart`          | `POST /auth/register/start`           | DPoP proof only                                 | `{ email, registrationRequest, registrationToken?, captchaToken?, termsAccepted? }` | `{ flowId, registrationResponse }`                                      | `forbidden` (registration off, token, CAPTCHA, terms or email policy)                             |
| `auth.registerFinish`         | `POST /auth/register/finish`          | DPoP proof only                                 | `{ flowId, registrationRecord }`                                                    | `{ status: "pending" }` or `{ status: "registered", session: Session }` | `conflict` (duplicate when disclosure is enabled), `unauthorized` (invalid flow)                  |
| `auth.verifyEmail`            | `POST /auth/register/verify-email`    | DPoP proof only                                 | `{ code }`                                                                          | `{ status: "verified" }`                                                | `unauthorized` (invalid code or wrong proof key)                                                  |
| `auth.loginStart`             | `POST /auth/login/start`              | DPoP proof only                                 | `{ email, loginRequest }`                                                           | `{ flowId, loginResponse }`                                             | `forbidden` (password login off)                                                                  |
| `auth.loginFinish`            | `POST /auth/login/finish`             | DPoP proof only                                 | `{ flowId, loginFinish }`                                                           | `Session`                                                               | `unauthorized` (failed exchange, unknown or unverified account, or revoked/deactivated proof key) |
| `auth.refresh`                | `POST /auth/refresh`                  | DPoP proof + refresh token, provisional allowed | `{ refreshToken }`                                                                  | `Session`                                                               | `unauthorized` (expired, wrong key, revoked or reused token)                                      |
| `auth.logout`                 | `POST /auth/logout`                   | DPoP session, provisional allowed               | —                                                                                   | `{}`                                                                    | —                                                                                                 |
| `auth.passwordLoginStart`     | `POST /auth/password/login/start`     | DPoP session                                    | `{ loginRequest }`                                                                  | `{ flowId, loginResponse }`                                             | `forbidden` (no password credential)                                                              |
| `auth.passwordRegisterStart`  | `POST /auth/password/register/start`  | DPoP session                                    | `{ flowId, loginFinish, registrationRequest }`                                      | `{ flowId, registrationResponse }`                                      | `unauthorized` (failed reauthentication)                                                          |
| `auth.passwordRegisterFinish` | `POST /auth/password/register/finish` | DPoP session                                    | `{ flowId, registrationRecord }`                                                    | `{}`                                                                    | `unauthorized` (invalid flow), `conflict` (credential changed)                                    |
| `auth.resetRequest`           | `POST /auth/password/reset/request`   | None                                            | `{ email }`                                                                         | `{ status: "pending" }`                                                 | `forbidden` (reset off)                                                                           |
| `auth.resetStart`             | `POST /auth/password/reset/start`     | DPoP proof only                                 | `{ email, code, registrationRequest }`                                              | `{ flowId, registrationResponse }`                                      | `unauthorized` (invalid code), `forbidden` (reset off)                                            |
| `auth.resetFinish`            | `POST /auth/password/reset/finish`    | DPoP proof only                                 | `{ flowId, registrationRecord }`                                                    | `{}`                                                                    | `unauthorized` (invalid flow), `conflict` (credential changed), `forbidden` (reset off)           |

`email` is the private canonical login email. `termsAccepted` is boolean, required as `true` when
registration requires terms. A `registerFinish` for an address that is not yet verified replaces the pending
registration and mails a new code; a `registerStart` alone replaces nothing. CAPTCHA verification uses the server's outbound client.
With `registration.hide_email_in_use: true`, registration start has identical shape and
observable handling for a new and a used address, and finish returns the same pending answer.
Only a new account is activated, by a one-use code delivered to that address and bound to the
registration and proof key. Verification issues no tokens: the client then logs in with OPAQUE.
When hiding is off, a used address gets `conflict` at finish. A new account gets a provisional
session at finish only if email verification is off.

Login start returns an OPAQUE fake response, with the same observable handling and limits, for an
unknown address and for one whose registration is not yet verified: a pending record is never used
to answer a login. The fake response uses a credential identifier that is stable per canonical email
and derived with a server secret, so repeating a request does not tell it from a real account. Login
start never returns a `userId`. Login
finish releases the ID only with a session after a successful real exchange. The proof key's
certificate determines whether the session is provisional.

Refresh rotates the token on its bound key and revokes its family on reuse after validating that
key. Logout ends the current session and its token family. Password change consumes a fresh
OPAQUE login for the current credential. The registration exchange it authorizes is usable only
by that certified session while the credential is current. A successful finish consumes the
authorization and ends every other session, including provisional sessions. Devices keep their
keys and certificates. Reset mails a one-use proof of email ownership for an existing password
account, retaining the generic pending answer even for unknown emails. It replaces only the
login credential, consumes the code at finish, and ends all sessions. Neither change nor reset
touches encryption keys.

## SSO

Role `generic`. `provider` is `google` or `apple`, enabled for the selected flow. `random32` and
`dpop_jkt` are 32 bytes each. `idToken` is a nonempty compact JWT. PKCE uses S256:
`code_challenge` is 32 bytes in base64url and `codeVerifier` is 43–128 ASCII unreserved characters.

| ID                 | Method and path                 | Auth            | Request                                                        | Response                                     | Additional errors                                                                                                             |
| ------------------ | ------------------------------- | --------------- | -------------------------------------------------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `sso.native`       | `POST /sso/{provider}/native`   | DPoP proof only | `{ idToken, random32, registrationToken?, termsAccepted? }`    | `Session`                                    | `unauthorized` (invalid token, nonce or key), `forbidden` (provider or registration unavailable)                              |
| `sso.start`        | `GET /sso/{provider}/start`     | None            | Query `{ redirect_uri, code_challenge, dpop_jkt, random32 }`   | 302 with provider URL in `Location`, no JSON | `forbidden` (provider or redirect disallowed)                                                                                 |
| `sso.callback`     | `GET /sso/{provider}/callback`  | None            | Query `{ state, code?, error? }`                               | 302 to the stored client URI, no JSON        | `unauthorized` (invalid state)                                                                                                |
| `sso.callbackForm` | `POST /sso/{provider}/callback` | None            | `application/x-www-form-urlencoded` `{ state, code?, error? }` | 302 to the stored client URI, no JSON        | `unauthorized` (invalid state)                                                                                                |
| `sso.exchange`     | `POST /sso/{provider}/exchange` | DPoP proof only | `{ code, codeVerifier, registrationToken?, termsAccepted? }`   | `Session`                                    | `unauthorized` (invalid, expired or used code, verifier, key or ID token), `forbidden` (provider or registration unavailable) |

`registrationToken` and `termsAccepted` are read only when the login creates an account, under the
same rules as `auth.registerStart`; a required one that is missing, or a refused one, is `forbidden` and no account is created.
CAPTCHA does not apply to SSO sign-up. `sso.start` query names follow OAuth, not the JSON forms.

For native login the server verifies issuer, signature, configured audience, expiry and the
[nonce](crypto-spec.md#sso-nonce-binding) recomputed from its own `server_name`, the proof key and
`random32`. Browser start accepts an absolute `redirect_uri` allowed by
[`sso.allowed_client_redirects`](configuration.md#sso) and stores it with the challenge, thumbprint
and random value under the one-use OIDC state. It derives the same nonce for the provider request.
The two callback requests come from the provider, not a client, and carry exactly one of `code` and
`error`. They are the exception to closed requests: unknown parameters are ignored. The callback consumes valid state before a 302 to the stored client URI with a
single-use Moneta `code` on success or `error=access_denied` on cancellation. Invalid state returns
`unauthorized` without a redirect. The exchange checks the code, S256 verifier, provider and proof
thumbprint, and verifies the provider ID token, including its nonce recomputed with the proven
thumbprint. It
consumes the Moneta code before issuing a session. Provider requests use the declared `sso`
outbound purpose. An email match never links accounts. The client keeps a fresh verifier and random
value for each attempt, sends the verifier only to the exchange endpoint, reports canceled or
failed sign-in, and checks the returned session binding before using it.

## Devices

Role `generic`. `Device` is `{ certificate, status, lastActiveAt? }` with a signed `device_cert`,
`status: "active" | "deactivated" | "revoked"`, and `lastActiveAt` a `time` hint. `deviceId` is
the UUIDv7 from the certificate.

| ID                   | Method and path                       | Auth                                       | Request           | Response                | Additional errors                                                                                     |
| -------------------- | ------------------------------------- | ------------------------------------------ | ----------------- | ----------------------- | ----------------------------------------------------------------------------------------------------- |
| `devices.list`       | `GET /devices`                        | DPoP session                               | —                 | `{ devices: Device[] }` | —                                                                                                     |
| `devices.register`   | `POST /devices`                       | DPoP session, provisional allowed          | `{ certificate }` | `{}`                    | `forbidden` (invalid certificate), `conflict` (no UMK or duplicate ID or key), `device_limit_reached` |
| `devices.deactivate` | `POST /devices/{deviceId}/deactivate` | DPoP provisional session after cap refusal | `{ refusalId }`   | `{}`                    | `forbidden` (invalid or consumed refusal), `not_found` (device no longer eligible)                    |
| `devices.revoke`     | `POST /devices/{deviceId}/revoke`     | DPoP session                               | `{ revocation }`  | `{}`                    | `forbidden` (invalid revocation), `not_found` (unknown device), `conflict` (inconsistent revocation)  |

First enrollment on an account without a UMK uses `keys.firstUpload`. Otherwise, registering
requires a current UMK signature, matching user and server, and `dskPub` equal to the proof key.
Repeat an identical accepted certificate without creating another device, even after certification.
A deactivated or revoked device ID or key cannot be registered again. The effective configured
limit is at most five active devices. Only after validating the otherwise admissible certificate,
the cap refusal is HTTP 409, nonretryable, with `error.details: { refusalId, devices: Device[] }`
containing active devices only. One deactivation of a listed device may consume this refusal,
bound to that provisional session and its attempted certificate. The accepted certificate promotes
that same session in place. The client verifies certificates before offering the choice,
then follows [At the device cap](identity-and-auth.md#at-the-device-cap) before signing a revocation.

Deactivation blocks the device key and frees a slot, while its directory certificate remains.
Signed revocation likewise denies the key immediately, including refresh and open sockets, and
publishes the signed object. Clients revoke with this endpoint; `keys.publishRevocation` is the same mutation on
the `keys` role, with the same checks and effect. A device's historical
records up to its verified cutoffs still count. Server status and activity are hints. Clients
apply signed evidence, show W8 for a newly verified own certificate and offer to finish
revoking a deactivated device as described in the identity spec.

## Keys

Role `keys`. `certificate`, `uekBinding`, `revocation`, `rotation` and `handleClaim` are the
[signed objects](crypto-spec.md#signed-objects) `device_cert`, `uek_binding`, `device_revocation`,
`umk_rotation` and `handle_claim`, respectively. A `Directory` is
`{ userId, serverName, umkPub, uekBinding, devices: certificate[], revocations: revocation[], rotations: rotation[], handleClaim? }`.
`umkPub` is Ed25519 (32 bytes); `backupBlob` is the 113-byte versioned encrypted blob.

### Directory and backup

| ID                       | Method and path                         | Auth                              | Request                                                                      | Response                                                                                      | Additional errors                                                                                       |
| ------------------------ | --------------------------------------- | --------------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `keys.firstUpload`       | `PUT /keys/self/initial`                | DPoP session, provisional allowed | `{ umkPub, uekBinding, backupBlob, certificate }`                            | `{}`                                                                                          | `forbidden` (invalid binding or certificate), `conflict` (already initialized differently)              |
| `keys.ownPublic`         | `GET /keys/self/public`                 | DPoP session, provisional allowed | —                                                                            | `{ status: "empty" }` or `{ status: "published", umkPub, uekBinding, rotations: rotation[] }` | —                                                                                                       |
| `keys.directory`         | `GET /keys/directory/{userId}`          | DPoP session                      | —                                                                            | `Directory`                                                                                   | `not_found` (no published directory)                                                                    |
| `keys.getBackup`         | `GET /keys/self/backup`                 | DPoP session, provisional allowed | —                                                                            | `{ backupBlob }`                                                                              | `not_found` (no backup)                                                                                 |
| `keys.putBackup`         | `PUT /keys/self/backup`                 | DPoP session                      | `{ umkPub, backupBlob }`                                                     | `{}`                                                                                          | `conflict` (named UMK is no longer current)                                                             |
| `keys.publishRevocation` | `PUT /keys/self/revocations/{deviceId}` | DPoP session                      | `{ revocation }`                                                             | `{}`                                                                                          | `forbidden` (invalid revocation), `not_found` (unknown device), `conflict` (inconsistent revocation)    |
| `keys.publishRotation`   | `POST /keys/self/rotations`             | DPoP session                      | `{ rotation, uekBinding, devices: certificate[], backupBlob, handleClaim? }` | `{}`                                                                                          | `forbidden` (invalid signatures, bindings or handle claim), `conflict` (stale key or active-device set) |

First upload verifies that the signed objects name this user and server, that their signatures
verify under the submitted UMK and that the certificate is for this proof key. It stores all four
fields and enrolls the device atomically in one user-partition port call. An identical repeat
succeeds. Own public keys use a distinct response with no certificates or revocations. A client
restoring keys compares the response against keys recovered from the backup or link and stops on
a mismatch. See [What the client does](identity-and-auth.md#sessions-without-a-device-certificate)
when no keys are reported. The client rejects a backup that fails authenticated decryption and
tells the user that restore failed.

Directory lookup is by known local `userId`, available to any certified account and subject to
`key_queries`. Clients check identifiers and signatures against the pinned UMK, or first pin per
the [identity rules](identity-and-auth.md#identity), and verify both signatures at each rotation.
They keep held revocations, reject invalid objects and show
[verification warnings](client-verification.md#warning-catalogue): W2 for a missing held revocation,
W1 for a valid rotation, W1b for conflicting or unverifiable rotations. A UEK must verify before
any key is sealed to it. A verification failure that prevents use is shown to the user.
Cross-signatures between users live in their encrypted personal spaces.

Revocation must name the path device and verify under the user's UMK. Publishing it stores the
revocation and blocks the device in one user-partition update. Identical repeats succeed.
Rotation follows [compromised-device revocation](crypto-spec.md#device-revocation). The client publishes
the compromised device's revocation first, so that device is no longer in the active set. The server
atomically replaces the current public keys, backup blob and current certificates for all
remaining active devices, conditional on the old UMK and that device set. It checks that the new
binding names the rotation's UEK and that each replacement certificate retains its device ID
and proof key. It retains the history and revocations needed to verify past records. A
`handleClaim` for the current handle under the new UMK is required when the account has a username, and refused
otherwise. The client takes the username from a claim it verified under the old UMK and shows it to
the user, never from an unsigned server value. A missing, extra or stale claim is `forbidden`. An identical accepted
rotation is safe to retry. The client still performs the recovery-key, escrow and space epoch
steps in the crypto spec.

### To-device inbox

An address is either `{ userId, deviceId }` or `{ ephPubNew }` (32-byte X25519 public key).
A mailbox selection is `{ ephPubNew? }`; absent means the caller's certified device. An item is
`{ messageId, type, fromDeviceId?, ciphertext }`. `messageId` is a server-issued UUID,
`type` is `sas | verify | link` and `ciphertext` is nonempty canonical base64url. `fromDeviceId`
is a routing hint taken from the sender's certificate, absent for a provisional sender.

| ID               | Method and path         | Auth                                                 | Request                              | Response               | Additional errors                                                                                              |
| ---------------- | ----------------------- | ---------------------------------------------------- | ------------------------------------ | ---------------------- | -------------------------------------------------------------------------------------------------------------- |
| `keys.inboxSend` | `POST /keys/inbox`      | DPoP session, provisional allowed for own link reply | `{ to, type, ciphertext }`           | `{ messageId }`        | `not_found` (recipient or offer unavailable), `forbidden` (address or type), `inbox_full`, `message_too_large` |
| `keys.inboxList` | `POST /keys/inbox/list` | DPoP session, provisional allowed for its offer      | `{ ephPubNew? }`                     | `{ messages: Item[] }` | `not_found` (offer unavailable)                                                                                |
| `keys.inboxAck`  | `POST /keys/inbox/ack`  | DPoP session, provisional allowed for its offer      | `{ ephPubNew?, messageIds: uuid[] }` | `{}`                   | `not_found` (offer unavailable)                                                                                |

The relay caps decoded ciphertext size, unacknowledged messages per mailbox (offers included), and
retention per message via [inbox limits](configuration.md#limits). `message_too_large` is HTTP
413, nonretryable. `inbox_full` is HTTP 429, retryable, with `Retry-After`. List returns up to 25
unexpired messages in enqueue order; ack names 1–25 distinct IDs, removes only matching messages in
the caller's mailbox, and is safe to repeat. A client acknowledges every listed message once it has
processed or rejected it, keeping locally any ciphertext it still needs, so that rejected messages
never hide later ones.

A certified sender addresses messages to the new device's link offer by `ephPubNew`, scoped to
the sender's own account. The first provisional session of that account to list a live offer
claims it atomically. Only that session may list or ack it. The first send to an unused `ephPubNew`
creates the offer, which expires `inbox_message_ttl` after that send. Listing an `ephPubNew` with no
offer returns `{ messages: [] }` and claims nothing, so the new device can poll while it shows the QR.
`not_found` means that the offer ended or that another session claimed it. A certified session cannot
claim an offer. The offer also ends when its
claiming provisional session ends. The provisional sender replies with `link`
only to a certified device of its own account through its claimed link. The certified device
continues sending to the offer. There is no separate link endpoint. The old device's public
ephemeral key travels inside the opaque first message; the QR secret stays off the wire.

For `sas` and `verify`, the sender must be certified, seal to a recipient UEK verified under a
pinned or verified UMK, and sign with its certified DSK. The versioned formats for these messages
and the `link` channel are specified by P1b-38. Clients check identity, addressing and message
bindings and the chain to the UMK, or authenticate the link through the QR channel. They drop
invalid messages and report the failed link or verification to the initiator. Relay ordering,
timestamps and routing hints never confer authenticity.

### Escrow

`pairId` is the UUID of an escrow OPAQUE record and its pepper. Certified setup, turn-off and
confirm, and provisional restore follow
[escrow setup and restore](crypto-spec.md#setup-password-change-and-restore). The cloud value
stays in the end-to-end encrypted platform store.

| ID                          | Method and path                     | Auth                              | Request                                | Response                                          | Additional errors                                                                                      |
| --------------------------- | ----------------------------------- | --------------------------------- | -------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `keys.escrowRegisterStart`  | `POST /keys/escrow/register/start`  | DPoP session                      | `{ registrationRequest, keepPairId? }` | `{ flowId, registrationResponse }`                | `forbidden` (escrow off)                                                                               |
| `keys.escrowRegisterFinish` | `POST /keys/escrow/register/finish` | DPoP session                      | `{ flowId, registrationRecord }`       | `{ pairId }`                                      | `unauthorized` (invalid flow), `forbidden` (escrow off)                                                |
| `keys.escrowPairs`          | `GET /keys/escrow/pairs`            | DPoP session                      | —                                      | `{ activePairId?, pendingPairIds: uuid[] }`       | —                                                                                                      |
| `keys.escrowCheckStart`     | `POST /keys/escrow/check/start`     | DPoP session, provisional allowed | `{ pairId, loginRequest }`             | `{ flowId, loginResponse }`                       | `not_found` (unavailable pair), `escrow_locked`, `forbidden` (escrow off)                              |
| `keys.escrowCheckFinish`    | `POST /keys/escrow/check/finish`    | DPoP session, provisional allowed | `{ flowId, loginFinish }`              | `{ sealedPepper, status: "active" \| "pending" }` | `unauthorized` (failed OPAQUE finish), `not_found` (pair gone), `forbidden` (escrow off)               |
| `keys.escrowConfirm`        | `POST /keys/escrow/confirm`         | DPoP session                      | `{ pairId, flowId }`                   | `{}`                                              | `not_found` (pair gone), `forbidden` (no successful check for this pair in this session or escrow off) |
| `keys.escrowDelete`         | `DELETE /keys/escrow`               | DPoP session                      | —                                      | `{}`                                              | —                                                                                                      |

Setup makes a pending pair and preserves the cloud value's `keepPairId` as prescribed by the
escrow spec. Pair listing omits destroyed pairs and includes at most three pending ones. A check
only uses the named pair, uses the distinct escrow OPAQUE identity and charges attempts atomically
at start. The `escrow_locked` refusal is HTTP 403, nonretryable; at lockout the server deletes
every pepper per the crypto spec. Expired or abandoned exchanges keep their charge. Success
returns only the 73-byte [`sealedPepper`](crypto-spec.md#pepper-transport) and status. The client
checks the version and AEAD for this session key, account and server, then opens its cloud blob
and the backup. Invalid answers, unknown pairs and lockout are shown with the recovery-key option.

Confirm uses the successful check's `flowId` for the same pair and session after the cloud write.
A provisional restore certifies its current key before confirming, which preserves the check
binding to that session. Confirm consumes the check authorization, promotes that pair, deletes
older pairs and resets the shared counter atomically. Retrying a completed confirm for the same
active pair returns `{}`, also with a consumed `flowId`, and leaves the counter untouched. Turning escrow off removes all server-side pairs and
the client deletes the platform value.
