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
the [derived ID](crypto-spec.md#device-id) from the certificate. A mismatch is an invalid
certificate (`forbidden`) at `devices.register`, `keys.firstUpload` and `keys.publishRotation`.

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

Clients apply [certificate admission](crypto-spec.md#device-id) to directory entries.

Role `keys`. `certificate`, `uekBinding`, `revocation`, `rotation` and `handleClaim` are the
[signed objects](crypto-spec.md#signed-objects) `device_cert`, `uek_binding`, `device_revocation`,
`umk_rotation` and `handle_claim`, respectively. A `Directory` is
`{ userId, serverName, umkPub, uekBinding, devices: certificate[], histories?: history[], revocations: revocation[], rotations: rotation[], handleClaim? }`.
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

For [record verification](client-verification.md#record-pipeline), the server keeps a user's
directory, including every certificate, rotation and revocation, as long as any space holds a
record by one of that user's devices, even after account closure. Retention does not change
[certificate admission after rotation](crypto-spec.md#after-a-rotation).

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
Rotation follows [compromised-device revocation](crypto-spec.md#device-revocation). Also accepted are
`histories?: history[]` and `revocations?: revocation[]`. Absent lists mean none.
A `history` is a signed `device_history` containing unsigned `{ cert, revocation }` for one user, server and device.
Clients publish both proofs per confirmed revoked device and verify every entry after checking rotations.
The server cannot judge confirmation. Malformed proofs give `malformed_request`, wrong identities
or invalid new UMK signatures give `forbidden`. A device in both `devices` and `histories` also gives
`forbidden`. A revocation published earlier through `keys.publishRevocation` stays valid. The client
may repeat it here with a new UMK signature.

The server atomically replaces the current public keys, backup blob and current certificates.
In the same transaction, it blocks each device named in `revocations` and removes it from the
active set. The old UMK must still be current and `devices` must match exactly the active devices
that remain after those revocations. Otherwise the server returns `conflict`. The server applies
the whole bundle or nothing. It checks that the new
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

## Users

Role `generic`. All calls require a certified DPoP session. `username` is the canonical bare
username defined in [Identity](identity-and-auth.md#identity), subject to the server's configured
[username policy](configuration.md#usernames). This API serves identities local to the selected server.

| ID                          | Method and path                | Request              | Response                                | Additional errors                                                    |
| --------------------------- | ------------------------------ | -------------------- | --------------------------------------- | -------------------------------------------------------------------- |
| `users.claimUsername`       | `PUT /users/username`          | `{ handleClaim }`    | `{}`                                    | `forbidden` (policy or invalid claim), `conflict` (name unavailable) |
| `users.releaseUsername`     | `DELETE /users/username`       | —                    | `{}`                                    | `forbidden` (policy forbids release)                                 |
| `users.lookup`              | `GET /users/lookup`            | Query `{ username }` | `Directory` with required `handleClaim` | `not_found` (no discoverable exact match)                            |
| `users.createInvite`        | `POST /users/invites`          | —                    | `{ inviteToken, expiresAt }`            | `conflict` (no published directory)                                  |
| `users.previewInvite`       | `POST /users/invites/preview`  | `{ inviteToken }`    | `Directory`                             | `not_found` (unknown, expired, consumed or unavailable)              |
| `users.getPresenceSettings` | `GET /users/presence-settings` | —                    | `PresenceSettings`                      | —                                                                    |
| `users.putPresenceSettings` | `PUT /users/presence-settings` | `PresenceSettings`   | `{}`                                    | —                                                                    |

`PresenceSettings` is `{ visibility, hideLastSeen }`. `visibility` is `"contacts_and_members"`,
`"contacts"` or `"nobody"`, and `hideLastSeen` is a boolean. [Presence](spaces.md#presence) defines
their meaning and defaults. The server is trusted to enforce them.

The claim must name the caller, this server and the requested username, and verify under the
caller's current UMK. A successful rename releases the old name under the same cooldown as explicit
release. Releasing an absent name succeeds. Lookup is exact and rate-limited. Clients parse a handle
locally, use its server for lookup and verify the returned claim against the requested username, server
and directory user ID, then apply the [directory checks](#directory-and-backup). The claim proves
control of the presented key. Initial handle assignment and availability depend on the server, so a
new result is first-use until independently verified. Reject an inconsistent answer visibly and keep
existing pins and their warnings.

`inviteToken` is opaque. `expiresAt` is a `time`. The inviter builds
`moneta://u/<userId>@<serverName>?token=<inviteToken>#<UMK fingerprint>` or encodes it as a QR,
using the local UMK fingerprint and a percent-encoded token. Preview does not consume the token.
The redeemer verifies the preview against the link's user ID, server and fingerprint and applies
existing pin and directory rules. If a check fails, show an invalid invite or the applicable
key-change warning and stop. Only explicit confirmation sends the [contact request](#contacts)
with the token. The app that previewed an invite is the app that confirms it: it never takes over a
preview from another app or device. The server checks only the token. It is trusted for the token's
expiry, single use and delivery. Tokens and full invite URLs never enter logs.

## Contacts

Role `generic`. All calls require a certified DPoP session. All user IDs in this section refer to
accounts on this server. `ContactRequest` is `{ fromUserId }` with a canonical `user_id`.
The authenticated recipient and sender ID identify an incoming pending request. `SentRequest` is
`{ userId, accepted }`: the target of the caller's own request, and `true` once that request's delivery
permission has started.

| ID                    | Method and path                           | Request                                             | Response                                              | Additional errors                                                                                     |
| --------------------- | ----------------------------------------- | --------------------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `contacts.request`    | `POST /contacts/requests`                 | `{ userId, username }` or `{ userId, inviteToken }` | `{}`                                                  | `not_found` (target or invite unavailable), `forbidden` (blocked or self), `conflict` (contact limit) |
| `contacts.list`       | `GET /contacts/requests`                  | —                                                   | `{ requests: ContactRequest[], sent: SentRequest[] }` | —                                                                                                     |
| `contacts.ackSent`    | `DELETE /contacts/sent/{userId}`          | —                                                   | `{}`                                                  | —                                                                                                     |
| `contacts.listBlocks` | `GET /contacts/blocks`                    | —                                                   | `{ userIds: user_id[] }`                              | —                                                                                                     |
| `contacts.accept`     | `POST /contacts/requests/{userId}/accept` | —                                                   | `{}`                                                  | `not_found` (no such request), `forbidden` (blocked), `conflict` (contact limit)                      |
| `contacts.ignore`     | `POST /contacts/requests/{userId}/ignore` | —                                                   | `{}`                                                  | —                                                                                                     |
| `contacts.block`      | `PUT /contacts/blocks/{userId}`           | —                                                   | `{}`                                                  | `not_found` (unknown user), `forbidden` (self)                                                        |
| `contacts.unblock`    | `DELETE /contacts/blocks/{userId}`        | —                                                   | `{}`                                                  | —                                                                                                     |

A request has no note or other free text. The username must currently resolve to the named user,
or the token must be valid for that inviter. With a token, consume it atomically with creating the
pending request in the inviter's partition. Repeating a request returns `{}` and creates no
duplicate, also with a token that this sender and target already used. Acceptance removes the pending
request and starts the server's delivery permission. If two users have requested each other, the
requests alone are no acceptance: the permission starts only after each user has accepted.
`contacts.accept` returns `{}` also while the other side of a crossed request is pending, and when
repeated, until a block discards the acceptance. Ignoring clears the pending request and leaves the
sender's entry at `accepted: false`.

Block is a server delivery rule for requests, invites and messages. It removes the delivery
permission in both directions and hides the blocker's presence from the blocked user. Repeating block,
unblock or ignore has the same effect. Unblocking restores no discarded request or permission.

The incoming list is a server delivery hint. Before the user sends or accepts a request, the client
fetches and verifies the other user's directory and applies the pin checks. Show an incoming request
as unverified until the user independently verifies the identity.

The contacts shown and used by a client come from its verified, encrypted `contact` records in the
personal space. A record is the user's own decision, and the client writes it through normal sync:

- the requester's client, when the user confirms the checked identity and sends the request;
- the accepting client, when its user accepts.

No server answer creates, changes or removes a `contact` record. A UMK-signed key change follows
[W1 and W1b](client-verification.md#warning-catalogue). A server-side acceptance or delivery
permission never authorizes sharing a key. A refusal to deliver is shown as a delivery failure.

`sent` and `accepted` are server hints. `accepted` only drives the display, "waiting" or "accepted,
according to the server", and says that delivery may start. The client calls `contacts.ackSent` once
it has shown the acceptance. The server then drops the accepted entry. The call keeps a pending
entry. Repeating it succeeds.

## Spaces

[Before genesis](sync-protocol.md#before-genesis) defines creation by the first accepted push.
Role `generic` owns only the reads below, both with a certified DPoP session.

| ID               | Method and path                 | Request | Response                                          | Additional errors                                       |
| ---------------- | ------------------------------- | ------- | ------------------------------------------------- | ------------------------------------------------------- |
| `spaces.list`    | `GET /spaces`                   | —       | [Listing spaces](sync-protocol.md#listing-spaces) | —                                                       |
| `spaces.members` | `GET /spaces/{spaceId}/members` | —       | `{ members: [{ userId, role }] }`                 | `not_found` (unknown space), `forbidden` (not a member) |

`spaceId` is UUIDv7 and `role` is `"admin"` or `"member"` within the space. The member list
comes from the access index. Compare it with the applied signed membership and show W4 on a
mismatch. Display and authorize membership actions from verified state only.

## Sync and messages

See [Pull](sync-protocol.md#pull) and [Push](sync-protocol.md#push) for the shared contract.
The `sync` role owns `sync.pull` and `sync.push` for personal and ledger spaces. The `messages`
role owns `messages.pull` and `messages.push` for chat spaces. All four require certified DPoP.

## Media

Role `media`. See [configuration](configuration.md#media) for the size, quota and expiry settings.
`objectId` is the canonical attachment UUID in [Files](crypto-spec.md#files).
`MediaUrl` is `{ url, expiresAt }`, an absolute HTTPS URL and its expiry as a `time`.

| ID                      | Method and path                   | Auth             | Request                      | Response                       | Additional errors                                                                        |
| ----------------------- | --------------------------------- | ---------------- | ---------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------- |
| `media.presignUpload`   | `POST /media/upload`              | DPoP session     | `{ size }`                   | `{ objectId, url, expiresAt }` | `upload_too_large`, `media_quota_exceeded`                                               |
| `media.completeUpload`  | `POST /media/{objectId}/complete` | DPoP session     | —                            | `{}`                           | `not_found` (no uploaded object, or expired), `forbidden` (not the uploader)             |
| `media.presignDownload` | `GET /media/{objectId}/download`  | DPoP session     | —                            | `MediaUrl`                     | `not_found` (no available object)                                                        |
| `media.delete`          | `DELETE /media/{objectId}`        | DPoP session     | —                            | `{}`                           | `not_found` (no such object), `forbidden` (not the uploader)                             |
| `media.localPut`        | `PUT /media/local/{objectId}`     | None (URL grant) | Query `{ token }`; raw bytes | `{}`                           | `forbidden` (invalid grant), `conflict` (other bytes already stored), `upload_too_large` |
| `media.localGet`        | `GET /media/local/{objectId}`     | None (URL grant) | Query `{ token }`            | Raw bytes                      | `forbidden` (invalid grant), `not_found` (no available object)                           |

`size` is the positive integer byte length of the complete encrypted object, including nonce and tag.
Upload reserves that size for the authenticated user and allocates the object ID. The actual byte
count must match the reservation. Use HTTP 413 `upload_too_large` above `media.max_upload_size`,
HTTP 409 `media_quota_exceeded` for the storage, upload-period or pending-upload quota, and
`malformed_request` for a length mismatch within the upload limit. Both new codes are nonretryable.

The uploader calls `media.completeUpload` before pushing the record that references the file. The
server checks the stored size against the reservation. A first completion after
[`media.unused_upload_expiry`](configuration.md#media) is `not_found`; repeating an earlier
completion succeeds. The server purges only uploads not completed within that time. Completion and
purge exclude each other. An object is available from completion until deletion. `media.delete`
removes the object and frees the uploader's storage quota. With the `s3` driver, the server's own
storage calls use the [outbound purpose](server.md#outbound-requests) `object_storage`.

The server cannot see references, so the client decides when a file may go:

| The upload                                                        | The client deletes it                                                                                    |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Never published, and nothing on the device can still publish it   | By itself                                                                                                |
| Never published, but something on the device can still publish it | Not yet                                                                                                  |
| Published: referenced in a pushed record                          | Only after the user explicitly confirms a warning: the file is gone for every member and device for ever |

A record in the local store, a queued write, a draft or a push under way can still publish a
reference. The device that uploaded the file checks this and deletes the file under the same lock as
its write queue, so no write that references the file is queued in between. Another device cannot
know the uploader's queue and never deletes an unpublished upload by itself.

A reference counts as pushed once the client has sent it, whatever the answer. Removing an attachment
or deleting its record does not delete a published file. When a file is gone, a member sees the
attachment as unavailable, and the rest of the record stays.

A certified caller who names an existing object can receive its ciphertext. Download sends no space
ID and provides no membership assurance. Rate limits and quota are per user, charged to the
authenticated requester for the applicable operation. For the local driver, the grant is an opaque
query token bound to its method, object and expiry, and to the issuing user for accounting. The
grant is the only authorisation of the two local routes. The local routes use
`application/octet-stream` for binary data. The S3 driver supplies its own presigned URL with the
same operation and expiry semantics. A successful upload fixes the bytes at that ID: a local PUT
retry with identical bytes returns `{}`. Clients do not log these URLs, send Moneta credentials to
transfer URLs, or follow redirects on them.

Only request an attachment from a verified record. Use that record's format, wrapped key and
authenticated plaintext size to validate the download per [Files](crypto-spec.md#files).
Display missing files as unavailable and reject invalid bytes with “could not be decrypted.”
The storage service is trusted for availability, quota and delivery of ciphertext.

## Pushers

Role `generic`. Both calls require a certified DPoP session.

| ID                 | Method and path   | Request                                 | Response | Additional errors                     |
| ------------------ | ----------------- | --------------------------------------- | -------- | ------------------------------------- |
| `pushers.register` | `POST /pushers`   | `{ pusherUrl, appId, kind, pushToken }` | `{}`     | `forbidden` (push off or URL refused) |
| `pushers.delete`   | `DELETE /pushers` | —                                       | `{}`     | —                                     |

`appId`, `kind` and `pushToken` use the [gateway forms](#push-gateway). `pusherUrl` is the
configured HTTPS gateway URL with the exact notify path, without credentials, query or fragment.
The server checks the [outbound policy](server.md#outbound-requests) at registration and delivery.
See [registration lifecycle](server.md#registration-the-client-tells-its-server-which-pusher-to-use)
for replacement and deletion. Clients register their configured target and show a refusal as push
unavailable. Push is a wake-up signal. Clients pull and verify before showing any content.

## Realtime

| ID                | Method and path           | Role       | Auth          | Request            | Response          | Additional errors                                                                   |
| ----------------- | ------------------------- | ---------- | ------------- | ------------------ | ----------------- | ----------------------------------------------------------------------------------- |
| `realtime.ticket` | `POST /realtime/ticket`   | `generic`  | DPoP session  | —                  | `{ ticket }`      | —                                                                                   |
| — (WebSocket)     | `GET /realtime` (upgrade) | `realtime` | None (ticket) | Query `{ ticket }` | HTTP 101, no JSON | `unauthorized` (invalid, used or expired ticket), `forbidden` (device access ended) |

The WebSocket upgrade has no registry entry. The opaque ticket is single-use and valid for
[`sessions.websocket_ticket_lifetime`](configuration.md#sessions). It binds to the issuing certified
device and session. The upgrade consumes it, checks device access and opens the only socket for that
device. Use WSS to the selected server and keep the ticket out of logs. Handshake errors use the
HTTP error envelope. Send JSON text frames, discriminated by `type`:

| Direction       | JSON object                                                               |
| --------------- | ------------------------------------------------------------------------- |
| Server → client | `{ type: "seq", spaceId, seq }`                                           |
| Server → client | `{ type: "ephemeral", spaceId, fromUser, fromDevice, nonce, ciphertext }` |
| Server → client | `{ type: "presence", userId, state, lastActive? }`                        |
| Server → client | `{ type: "revoked" }`                                                     |
| Client → server | `{ type: "ephemeral.send", spaceId, nonce, ciphertext }`                  |
| Client → server | `{ type: "presence.set", state }`                                         |
| Client → server | `{ type: "presence.subscribe", userIds }`                                 |
| Both            | `{ type: "ping" }` or `{ type: "pong" }`                                  |

IDs, positive `seq`, `time` and ciphertext follow the canonical JSON forms. The nonce is
24 bytes. The server checks the decoded ciphertext size against `limits.max_ephemeral_size`.
Server presence states are `"online"`, `"idle"`, `"offline"`. The device sends `"online"` or
`"idle"`. `lastActive` is a rounded `time`, omitted when unavailable or hidden.
`userIds` is a list of distinct user IDs. It replaces the device's presence subscription and is
bounded by `presence.max_subscriptions`. The server enforces visibility per
[Presence](spaces.md#presence), and computes offline from live connections. Clients show presence
as approximate for the requested users only.

The server routes space signals automatically using the membership index: `seq` and `ephemeral` go
only to current members of the space. It stamps ephemeral sender fields from the socket. It applies
the configured rate limits and drops unauthorized, oversized, disabled or rate-limited live events.
Client frames are closed objects. Invalid shapes close the socket with 1008. Clients drop unknown or
malformed server messages and strip unknown fields on known shapes. Reply to `ping` with `pong` on
the live connection, with heartbeats roughly every 30 seconds. On `revoked` the server closes the
socket. The client stops using it and relies on the usual HTTP session checks and signed revocation
evidence, never on the frame as durable evidence.

`seq` only prompts a pull. It never advances the local cursor or changes verified state. On
reconnect the client restores presence subscriptions and pulls from its stored cursors. If the
socket is unavailable, it polls pull. Record ciphertext never travels on this socket.

Open ephemeral events using [the specified AEAD](crypto-spec.md#ephemeral-events) and [the event
payload and lifetime](spaces.md#typing-chat-and-composing-wallet). Show a named indicator only for a
valid live event whose `fromDevice` matches a verified, unrevoked certificate of `fromUser` in the
applied membership. Treat `until` as at most the time of receipt plus 10 s. Drop mismatches and
failures to open or parse. An expired event shows nothing; see the
[explicit stop](spaces.md#typing-chat-and-composing-wallet). The indicator is a hint because members
share the key.
Presence uses [Redis heartbeat state](spaces.md#presence). Presence and ephemeral events expire,
never reach durable storage and never generate push.

## Push gateway

`POST /_moneta/push/v1/notify` belongs to `apps/pusher`, outside the client API and server worker
roles. It uses HTTPS and no Moneta session or DPoP. The caller is the Moneta delivery task, using
the registered URL and the [outbound policy](server.md#outbound-requests) for purpose `pusher`.

The closed JSON request is `{ appId, kind, pushToken, counter }`. `appId` is a nonempty bundle or
application ID, `kind` is `"apns"`, `"fcm"` or `"unifiedpush"`, `pushToken` is a nonempty opaque
destination reference, and `counter` is the unread badge count as a `uint`. For UnifiedPush the
reference belongs to the gateway, which handles distributor delivery. The wake-up carries no space,
sender or content. The client treats the badge count as a hint and pulls verified data.

HTTP 200 returns `{ rejected: string[] }`, containing only permanently rejected tokens from the
request, or an empty list if none. Errors use the common envelope, including `malformed_request`,
`forbidden` (unconfigured app or kind), `rate_limited` and `disabled`. A temporary provider
failure is HTTP 503 `delivery_unavailable`, retryable with `Retry-After`. The server relies on the
gateway for provider delivery and rejection. It honors rejection only for the token sent and
removes the target only if it still matches that registration. Temporary failures follow
[push retry settings](configuration.md#push).
