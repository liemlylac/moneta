# Server configuration reference (`moneta.yaml`)

Every server setting lives in YAML (INVARIANT #25). This document lists every key of `moneta.yaml`
and of the per-instance file, with its default. Defaults are starting values; Phase 3 tunes them
with load tests, and this table is updated in the same change. Design context:
[`server.md`](server.md).

## Conventions

- **Files**: `moneta --config moneta.yaml --config workers/<name>.yaml`. Files merge in order; a later
  file overrides an earlier one key by key.
- **Validation**: a Zod schema checks the merged config at start. An unknown key, a wrong type or a
  missing required value stops the process with the key's path in the message.
- **Secrets**: any key ending in `_secret`, `_password` or `_key` also accepts `<name>_path`, a file
  read at start (Docker / Kubernetes secrets). Inline and `_path` together is an error.
- **Durations**: `500ms`, `30s`, `5m`, `1h`, `7d`, `4w`, or `infinity` where allowed.
  **Sizes**: `512K`, `50M`, `1G`.
- **Rate limits** use one shape everywhere, a token bucket shared by all instances through Redis:
  `{ per_second: <refill rate>, burst_count: <bucket size> }`.
- **Reload**: `SIGHUP` (or `moneta admin reload`) re-reads the files and applies the keys marked
  _reloadable_ without a restart. Other changes need a restart; the process logs which.
- **Published to clients**: keys marked _published_ are exposed in discovery
  (`/.well-known/moneta/server`) so clients can adapt (e.g. hide the sign-up button).

## Full example

```yaml
server:
  server_name: example.com
  public_base_url: https://moneta.example.com
  web_client_url: https://app.example.com
  serve_discovery: true
  admin_contact: mailto:admin@example.com
  disabled: false
  disabled_message: This server is temporarily unavailable.

registration:
  enabled: false
  requires_token: false
  requires_email_verification: true
  allowed_emails: []
  captcha: { provider: none }
  shared_secret_path: /secrets/registration_shared_secret

usernames:
  enabled: true
  release_cooldown: 30d

password:
  enabled: true
  policy: { minimum_length: 10 }

sessions:
  access_token_lifetime: 10m
  refresh_token_idle_lifetime: 90d
  session_lifetime: infinity
  delete_stale_devices_after: null

sso:
  native:
    google: { enabled: true, client_ids: [] }
    apple: { enabled: true, client_ids: [] }
  browser_providers: []

escrow:
  enabled: true
  max_password_attempts: 10

rate_limits:
  global:
    per_ip: { per_second: 20, burst_count: 100 }
    per_user: { per_second: 20, burst_count: 100 }
  exempt_ips: []
  exempt_users: []

limits:
  max_request_body: 2M
  max_monthly_active_users: null
  inbox_message_ttl: 7d
  max_inbox_message_size: 64K
  max_inbox_messages_per_device: 1000

storage:
  driver: postgres
  postgres:
    host: postgres
    database: moneta
    user: moneta
    password_path: /secrets/db_password
    pool: { min: 5, max: 20 }

redis: { host: redis, port: 6379 }

media:
  driver: s3
  s3:
    endpoint: https://s3.example.com
    bucket: moneta-media
    region: auto
    access_key_id: moneta-media-key-id
    secret_access_key_path: /secrets/s3_secret_access_key
  max_upload_size: 50M
  quota_per_user: 1G

presence: { enabled: true }

push: { enabled: true, jitter_delay: 0s }

outbound:
  pusher: { allow: [push.moneta.liemlylac.com] }
  federation: { allow: [] }
  sso: { allow: [] }

email:
  smtp_host: smtp.example.com
  smtp_user: moneta
  smtp_password_path: /secrets/smtp_password
  from: Moneta <noreply@example.com>

retention:
  tombstone_purge_after: 90d
  client_ip_max_age: 28d

terms:
  require_at_registration: false

observability:
  logging: { level: info, format: json }
  metrics: { enabled: false }

tasks: {}

cors:
  allowed_origins: [https://app.example.com]
```

## `server`

| Key                 | Default                                     | Notes                                                                                                                         |
| ------------------- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `server_name`       | required                                    | Permanent name inside every user ID and signature. Stored at first start; the server refuses to start if it later differs.    |
| `public_base_url`   | `https://<server_name>`                     | Where clients reach the API. Change it freely to move hosts.                                                                  |
| `web_client_url`    | `null`                                      | If set, `GET /` on the API host redirects there. The API never serves the web client itself (INVARIANT #18).                  |
| `serve_discovery`   | `true`                                      | Serve `/.well-known/moneta/server` on this host. Turn off when `server_name`'s own web server serves it.                      |
| `discovery_extra`   | `{}`                                        | Extra top-level keys in the discovery document (e.g. a support URL); clients ignore them. _published_                         |
| `admin_contact`     | `null`                                      | Shown in errors when the server is disabled or full. _published_                                                              |
| `disabled`          | `false`                                     | Maintenance switch: every client request except discovery and health returns `503` with `disabled_message`. _reloadable_      |
| `disabled_message`  | `"This server is temporarily unavailable."` | _reloadable_                                                                                                                  |
| `signing_key_path`  | `/data/signing.key`                         | Ed25519 server key; generated on first start if missing.                                                                      |
| `old_signing_keys`  | `{}`                                        | Retired keys `{ key_id: { key, expired_at } }`, still published so old signatures verify.                                     |
| `trusted_proxies`   | `[]`                                        | CIDRs whose `X-Forwarded-For` / `X-Forwarded-Proto` are trusted; others are ignored. Rate limits use the resulting client IP. |
| `request_id_header` | `null`                                      | Header carrying the proxy's request id (e.g. `X-Request-Id`); echoed in the response, available to handlers and never logged. |

## `registration`

| Key                           | Default | Notes                                                                                                                                                              |
| ----------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `enabled`                     | `false` | Turn self-service sign-up on or off. Off: accounts are created only by an admin or with the shared secret. _reloadable, published_                                 |
| `requires_token`              | `false` | Sign-up needs a registration token (created with `moneta admin tokens create --uses 5 --expires 7d`). _reloadable, published_                                      |
| `requires_email_verification` | `true`  | Email must be verified before the account is usable. Needs `email`. _published_                                                                                    |
| `allowed_emails`              | `[]`    | If non-empty, only addresses matching one of these patterns may register (e.g. `"^.*@company\\.com$"`). _reloadable_                                               |
| `sso_registration`            | `true`  | First SSO login creates an account. `false` = SSO only logs in existing accounts. _reloadable_                                                                     |
| `captcha.provider`            | `none`  | `none`, `hcaptcha`, `turnstile` or `recaptcha`; with `site_key` (_published_), `secret`, `verify_url`. Only on sign-up. Verified via `outbound` purpose `captcha`. |
| `attestation`                 | `off`   | `off` or `signal`: App Attest / Play Integrity as one anti-spam signal at sign-up, never a gate (D11). Public instance only.                                       |
| `shared_secret`               | `null`  | Lets provisioning scripts create accounts with an HMAC over the request, even when `enabled: false`.                                                               |
| `hide_email_in_use`           | `true`  | Sign-up and reset hide whether an address has an account. With `false`, duplicate sign-up returns `conflict`.                                                      |

`enabled: false` + no token = closed; `enabled: true` + `requires_token: true` = invite only;
`enabled: true` = open. The discovery document publishes
`registration: { enabled, requiresToken, requiresEmailVerification, captcha }`.

When email registration is enabled, `registration.hide_email_in_use: true` requires
`registration.requires_email_verification: true`. The server refuses to start with the incompatible
combination and names both keys. Hidden registration returns the same pending answer for new and
used addresses and issues no session before proof of address ownership.

## `usernames`

| Key                         | Default       | Notes                                                                                                                                              |
| --------------------------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enabled`                   | `true`        | Users may claim a `@username`. Off: users are reachable only by invite link. _published_                                                           |
| `min_length` / `max_length` | `3` / `32`    | After normalisation (NFKC, lowercase, `[a-z0-9._-]`).                                                                                              |
| `reserved`                  | built-in list | Extra names nobody may claim (`admin`, `support`, …). Characters `a-z 0-9 . _ -`; `*` matches any run of characters (`admin*`), but not `*` alone. |
| `release_cooldown`          | `30d`         | How long a released username stays unclaimable by others.                                                                                          |
| `allow_change`              | `true`        | Users may change their username.                                                                                                                   |

## `password`

OPAQUE means the server never sees the password, so it **cannot** check a policy. The policy is
published and enforced by clients; it is a UX rule, not a security boundary.

| Key                                                                                   | Default            | Notes                                                                                       |
| ------------------------------------------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------- |
| `enabled`                                                                             | `true`             | `false` = SSO-only server: no email + password sign-up or login. _published_                |
| `opaque_server_setup_path`                                                            | `/data/opaque.key` | OPAQUE server setup; generated on first start. Never rotate: it invalidates every password. |
| `policy.minimum_length`                                                               | `10`               | _published_                                                                                 |
| `policy.require_digit` / `require_symbol` / `require_lowercase` / `require_uppercase` | `false`            | _published_                                                                                 |
| `reset.enabled`                                                                       | `true`             | Password reset by email. Keys are untouched (the password protects none).                   |
| `reset.token_lifetime`                                                                | `1h`               |                                                                                             |

## `sessions`

| Key                           | Default    | Notes                                                                                                                          |
| ----------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `access_token_lifetime`       | `10m`      | DPoP-bound JWT.                                                                                                                |
| `refresh_token_idle_lifetime` | `90d`      | A device unused this long must log in again. `infinity` allowed.                                                               |
| `session_lifetime`            | `infinity` | Absolute limit since login.                                                                                                    |
| `delete_stale_devices_after`  | `null`     | Daily task deactivates devices unused this long and removes their push targets; certificates are kept.                         |
| `dpop.nonce_lifetime`         | `5m`       | Server-issued `DPoP-Nonce` validity.                                                                                           |
| `dpop.max_clock_skew`         | `60s`      | Accepted difference for a proof's `iat`.                                                                                       |
| `websocket_ticket_lifetime`   | `30s`      | Single-use ticket for the `realtime` socket.                                                                                   |
| `max_devices_per_user`        | `5`        | Active certificates per account. May lower the protocol cap of 5. Provisional login remains available for recovery at the cap. |

## `sso`

| Key                                        | Default | Notes                                                                                                                                                                                                                                                                 |
| ------------------------------------------ | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `native.google.enabled` / `.apple.enabled` | `true`  | Accept native ID tokens. _published_                                                                                                                                                                                                                                  |
| `native.<provider>.client_ids`             | `[]`    | Accepted `aud` values: the official app's client IDs and those of any app build you trust.                                                                                                                                                                            |
| `browser_providers[]`                      | `[]`    | Server-side OIDC for web/desktop. Each: `id`, `name`, `issuer`, `discover` (`true`), `client_id`, `client_secret`, `scopes` (`[openid, email]`), `pkce` (`always`), and `authorization_endpoint`, `token_endpoint`, `jwks_uri` (only and all with `discover: false`). |
| `allowed_client_redirects`                 | `[]`    | Client origins / URL schemes the browser flow may redirect to after login (e.g. `moneta://sso`, `https://app.example.com`).                                                                                                                                           |
| `auto_link_by_email`                       | —       | Not configurable: never linked automatically (account-takeover risk). Linking happens inside a session.                                                                                                                                                               |

Provider hosts are added to `outbound.sso` automatically.

## `escrow`

| Key                     | Default | Notes                                                                           |
| ----------------------- | ------- | ------------------------------------------------------------------------------- |
| `enabled`               | `true`  | Offer recovery-key escrow (escrow password + server `pepper`). _published_      |
| `max_password_attempts` | `10`    | Check attempts before `pepper` is deleted. Lowering it later never revives any. |
| `password_min_length`   | `8`     | Characters; values below 8 are rejected at startup. _published_                 |

## `rate_limits`

All limits are token buckets in Redis, shared by every instance. _reloadable_. A request is checked
against the **global** buckets first, then the action's own bucket. A refused request gets `429`
with `Retry-After`.

| Key                                      | Default (per_second / burst) | Keyed by                                          |
| ---------------------------------------- | ---------------------------- | ------------------------------------------------- |
| `global.per_ip`                          | 20 / 100                     | client IP, every endpoint                         |
| `global.per_user`                        | 20 / 100                     | user, every endpoint                              |
| `registration`                           | 0.17 / 3                     | IP                                                |
| `registration_token_validity`            | 0.1 / 5                      | IP                                                |
| `login.address`                          | 0.003 / 5                    | IP                                                |
| `login.account`                          | 0.003 / 5                    | target account                                    |
| `login.failed_attempts`                  | 0.17 / 3                     | target account, failures                          |
| `email_validation`                       | 0.003 / 5                    | IP and address                                    |
| `password_reset`                         | 0.003 / 3                    | address                                           |
| `escrow_password_check`                  | 0.003 / 3                    | user (on top of the hard attempt cap)             |
| `sync_push`                              | 5 / 50                       | device                                            |
| `sync_pull`                              | 10 / 100                     | device                                            |
| `messages_send`                          | 1 / 20                       | user                                              |
| `space_creation`                         | 0.016 / 10                   | user                                              |
| `invites.per_issuer`                     | 0.3 / 10                     | inviter                                           |
| `invites.per_receiver`                   | 0.003 / 5                    | invitee                                           |
| `invites.per_space`                      | 0.3 / 10                     | space                                             |
| `contact_requests.per_sender`            | 0.01 / 10                    | sender                                            |
| `contact_requests.per_receiver`          | 0.003 / 5                    | receiver                                          |
| `username_lookup`                        | 0.1 / 20                     | user, or IP if anonymous                          |
| `key_queries`                            | 1 / 50                       | user                                              |
| `media_create`                           | 10 / 50                      | user                                              |
| `ephemeral_events`                       | 1 / 5                        | device                                            |
| `presence_updates`                       | 0.1 / 1                      | user                                              |
| `realtime_connections`                   | 0.1 / 5                      | user (new sockets)                                |
| `reports`                                | 1 / 5                        | user                                              |
| `federation.window_size`                 | `1s`                         | remote server (Phase 11)                          |
| `federation.sleep_limit` / `sleep_delay` | 10 / `500ms`                 | requests beyond the limit in a window are delayed |
| `federation.reject_limit`                | 50                           | concurrent requests beyond this are refused       |
| `federation.concurrent`                  | 3                            | processed at once per server                      |

| Key            | Default | Notes                                                     |
| -------------- | ------- | --------------------------------------------------------- |
| `exempt_ips`   | `[]`    | CIDRs skipping every bucket (monitoring, load tests).     |
| `exempt_users` | `[]`    | `user_id`s skipping every bucket except login and escrow. |

## `limits`

| Key                             | Default | Notes                                                                                                                                            |
| ------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `max_request_body`              | `2M`    | Every endpoint except media upload. Also set on the reverse proxy.                                                                               |
| `max_record_size`               | `64K`   | Ciphertext of one record after padding; at most the protocol ceiling `MAX_RECORD_SIZE = 65536`.                                                  |
| `max_records_per_push`          | `500`   | At most the protocol ceiling `MAX_PUSH_RECORDS = 500`.                                                                                           |
| `max_pull_page`                 | `500`   | Upper bound for `limit` on pull; at most the protocol ceiling `MAX_PULL_LIMIT = 500`.                                                            |
| `max_ephemeral_size`            | `1K`    | One ephemeral event.                                                                                                                             |
| `max_spaces_per_user`           | `500`   |                                                                                                                                                  |
| `max_members_per_space`         | `6`     | Users per shared wallet or chat. May lower the protocol cap of 6.                                                                                |
| `inbox_message_ttl`             | `7d`    | Maximum retention of an unacknowledged to-device message or link offer.                                                                          |
| `max_inbox_message_size`        | `64K`   | Maximum decoded ciphertext size of one to-device message.                                                                                        |
| `max_inbox_messages_per_device` | `1000`  | Positive maximum number of unacknowledged, unexpired messages per device or link offer.                                                          |
| `max_contacts_per_user`         | `2000`  |                                                                                                                                                  |
| `max_monthly_active_users`      | `null`  | When reached, new sign-ups and logins of users inactive this month get a "server full" error with `admin_contact`. `null` = no cap. _reloadable_ |
| `mau_trial_days`                | `0`     | Days a new account is active before it counts toward the cap.                                                                                    |
| `mau_stats_only`                | `false` | Count monthly active users (metrics) without enforcing a cap.                                                                                    |
| `mau_reserved_emails`           | `[]`    | Accounts that are never blocked by the cap (admins, support).                                                                                    |

## `storage`

| Key                                                               | Default                | Notes                                                                                      |
| ----------------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------ |
| `driver`                                                          | `postgres`             | `postgres` or `memory` (tests only). Others when adapters exist (D23).                     |
| `postgres.host` / `port` / `database` / `user` / `password`       | — / `5432` / — / — / — | Connection. `sslmode` and `ca_file` optional.                                              |
| `postgres.pool.min` / `.max`                                      | `5` / `20`             | Per instance.                                                                              |
| `postgres.statement_timeout`                                      | `30s`                  |                                                                                            |
| `postgres.read_replicas`                                          | `[]`                   | Same shape as the primary; pulls may read from them.                                       |
| `postgres.role_credentials`                                       | `{}`                   | Per worker role `{ user, password }` for least privilege (`server.md`); unset = main user. |
| `postgres.citus`                                                  | `false`                | Create distributed / reference tables in migrations.                                       |
| `migrations.run_on_start`                                         | `true`                 | Only an instance with role `generic` or `all` runs them.                                   |
| `migrations.background.batch_size` / `.batch_duration` / `.sleep` | `100` / `100ms` / `1s` | Long data migrations run in small batches in the background.                               |

## `redis`

| Key                                                         | Default                       | Notes                                       |
| ----------------------------------------------------------- | ----------------------------- | ------------------------------------------- |
| `host` / `port` / `path`                                    | `localhost` / `6379` / `null` | `path` = Unix socket, overrides host/port.  |
| `username` / `password` / `db`                              | `null` / `null` / `0`         |                                             |
| `tls` / `ca_file` / `certificate_file` / `private_key_file` | `false` / `null` …            |                                             |
| `cluster_nodes`                                             | `[]`                          | Redis Cluster seed nodes instead of `host`. |

## `media`

| Key                                                                                              | Default       | Notes                                                                                   |
| ------------------------------------------------------------------------------------------------ | ------------- | --------------------------------------------------------------------------------------- |
| `driver`                                                                                         | `local`       | `local` or `s3`.                                                                        |
| `local.path`                                                                                     | `/data/media` |                                                                                         |
| `s3.endpoint` / `bucket` / `region` / `access_key_id` / `secret_access_key` / `force_path_style` | —             | S3, R2, MinIO. `access_key_id` and `secret_access_key` are required with an `s3` block. |
| `presign_lifetime`                                                                               | `5m`          | Upload and download URLs.                                                               |
| `max_upload_size`                                                                                | `50M`         | _published_                                                                             |
| `quota_per_user`                                                                                 | `1G`          | `null` = no quota. _published_                                                          |
| `upload_limits[]`                                                                                | `[]`          | Extra caps over time: `{ period: 1d, max_size: 500M }`.                                 |
| `max_pending_uploads`                                                                            | `5`           | Presigned but not completed, per user.                                                  |
| `unused_upload_expiry`                                                                           | `24h`         | Uploads not completed within this are purged (`media_purge` task).                      |
| `download_rate`                                                                                  | `null`        | `{ per_second: 87K, burst: 500M }` per user for the `local` driver.                     |

## `presence` and ephemeral events

| Key                                | Default | Notes                                                    |
| ---------------------------------- | ------- | -------------------------------------------------------- |
| `presence.enabled`                 | `true`  | `false`: no presence at all. _published, reloadable_     |
| `presence.idle_timeout`            | `5m`    | No input / app in background → `idle`.                   |
| `presence.offline_timeout`         | `90s`   | No socket ping → `offline`.                              |
| `presence.last_active_granularity` | `5m`    | Rounding of `last_active` shown to others.               |
| `presence.max_subscriptions`       | `200`   | Users one device may subscribe to.                       |
| `ephemeral.enabled`                | `true`  | Typing and composing indicators. _published, reloadable_ |
| `ephemeral.max_age`                | `10s`   | Events older than this are dropped.                      |

## `push`

| Key                               | Default     | Notes                                                                               |
| --------------------------------- | ----------- | ----------------------------------------------------------------------------------- |
| `enabled`                         | `true`      | `false`: no push notifications; clients rely on the socket. _published_             |
| `jitter_delay`                    | `0s`        | Random delay up to this before each push, so push timing reveals less about writes. |
| `timeout`                         | `10s`       | Call to a pusher.                                                                   |
| `retry.max_attempts` / `.backoff` | `5` / `30s` | Doubling backoff per pusher host.                                                   |

Payloads never include content (INVARIANT #20); there is no option to include it.

## `outbound`

One entry per purpose: `pusher`, `federation`, `sso`, `captcha`, `object_storage`, `error_reporting`
([purposes](server.md#outbound-requests)). Each:

| Key                      | Default         | Notes                                                         |
| ------------------------ | --------------- | ------------------------------------------------------------- |
| `allow`                  | see `server.md` | Hosts, `*.domain` or `"*"`. Empty = purpose off. _reloadable_ |
| `allow_private_networks` | `[]`            | CIDRs allowed despite the non-public IP block.                |
| `timeout`                | `10s`           |                                                               |

| Key (top level)              | Default  | Notes                                                                                                        |
| ---------------------------- | -------- | ------------------------------------------------------------------------------------------------------------ |
| `outbound.proxy`             | `null`   | `{ https: http://proxy:3128, no_proxy: [] }` for networks that require it; allow-lists still apply by host.  |
| `outbound.blocked_ip_ranges` | built-in | Loopback, private, link-local, CGNAT, multicast, documentation ranges (IPv4 and IPv6). Extend, never shrink. |

## `federation` (Phase 11)

| Key                                                  | Default            | Notes                                               |
| ---------------------------------------------------- | ------------------ | --------------------------------------------------- |
| `client_timeout`                                     | `60s`              | One outbound S2S request.                           |
| `retry.min_interval` / `max_interval` / `multiplier` | `10m` / `1w` / `2` | Backoff per destination after failures.             |
| `tls.minimum_version`                                | `1.2`              |                                                     |
| `tls.custom_ca_files`                                | `[]`               | Replace system CAs for S2S (private federations).   |
| `allow_username_lookup`                              | `true`             | Remote servers may resolve this server's usernames. |

Who federates is `outbound.federation.allow` ([`server.md`](server.md#federation)).

## `email`

| Key                           | Default                                      | Notes                                                                              |
| ----------------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------- |
| `smtp_host` / `smtp_port`     | `localhost` / `465` if `force_tls` else `25` |                                                                                    |
| `smtp_user` / `smtp_password` | `null`                                       |                                                                                    |
| `force_tls`                   | `false`                                      | Implicit TLS from the first byte.                                                  |
| `require_transport_security`  | `true`                                       | Refuse to send without STARTTLS.                                                   |
| `tls_name`                    | `smtp_host`                                  | Certificate name to verify.                                                        |
| `from`                        | required if email is used                    | e.g. `Moneta <noreply@example.com>`.                                               |
| `app_name`                    | `Moneta`                                     |                                                                                    |
| `validation_token_lifetime`   | `1h`                                         |                                                                                    |
| `templates_dir`               | `null`                                       | Override the built-in templates.                                                   |
| `security_notices`            | `true`                                       | Mail the user on new-device login, password change, escrow lockout. Never content. |

No email notifications about messages or transactions exist: the server cannot read them.

## `retention`

| Key                     | Default | Notes                                                                         |
| ----------------------- | ------- | ----------------------------------------------------------------------------- |
| `tombstone_purge_after` | `90d`   | Deleted records removed by `tombstone_purge`. Clients older than this resync. |
| `client_ip_max_age`     | `28d`   | Last-seen IPs per device. `null` = keep.                                      |
| `audit_log_max_age`     | `365d`  | Metadata-only audit table.                                                    |
| `outbox_max_age`        | `7d`    | Processed outbox entries.                                                     |
| `deleted_account_grace` | `30d`   | Account deletion can be cancelled within this window, then data is purged.    |

Retention of record **content** is not a server setting: the server cannot tell records apart.

## `terms`

| Key                       | Default | Notes                                                                     |
| ------------------------- | ------- | ------------------------------------------------------------------------- |
| `require_at_registration` | `false` | Sign-up requires accepting the current policy. _published_                |
| `version`                 | `null`  | Changing it asks existing users to accept again.                          |
| `documents[]`             | `[]`    | `{ name: Terms, url }`, `{ name: Privacy policy, url }`. _published_      |
| `block_until_accepted`    | `false` | Users who have not accepted the current version can only read, not write. |

## `observability`

| Key                           | Default                           | Notes                                                                  |
| ----------------------------- | --------------------------------- | ---------------------------------------------------------------------- |
| `logging.level`               | `info`                            | Per-module overrides: `logging.modules: { sync: debug }`. _reloadable_ |
| `logging.format`              | `json`                            | `json` or `text`. Fields are filtered by `safeLog()` (INVARIANT #3).   |
| `metrics.enabled`             | `false`                           | Prometheus endpoint.                                                   |
| `metrics.listen`              | `{ port: 9090, bind: 127.0.0.1 }` | Separate listener, never on the public port.                           |
| `tracing.enabled`             | `false`                           | OpenTelemetry; `endpoint`, `sample_rate` (`0.01`).                     |
| `error_reporting.dsn`         | `null`                            | Sentry-compatible; `null` disables reporting.                          |
| `error_reporting.environment` | `null`                            |                                                                        |

Error reports are sent through the outbound client under the `error_reporting` purpose, never
directly. The allow-list defaults to empty (off); the host of a configured DSN is added
automatically. Only the Sentry-compatible envelope endpoint of the DSN project
(`/api/<project_id>/envelope/`) is allowed, subject to all outbound request rules. A report carries
only an error class, a code and code locations, never exception text, breadcrumbs or request data.

There is no usage reporting to the project.

## `caches`

| Key             | Default | Notes                                                |
| --------------- | ------- | ---------------------------------------------------- |
| `global_factor` | `1.0`   | Multiplies every in-process cache size. _reloadable_ |
| `per_cache`     | `{}`    | e.g. `{ device_certs: 2.0 }`. _reloadable_           |
| `entry_ttl`     | `30m`   |                                                      |

## `admin`

| Key           | Default | Notes                                                 |
| ------------- | ------- | ----------------------------------------------------- |
| `api_enabled` | `true`  | Admin HTTP API on the `generic` role.                 |
| `allowed_ips` | `[]`    | If non-empty, the admin API answers only these CIDRs. |

Admins are users with the admin flag, set with `moneta admin users promote <user_id>`.

## `tasks`, `cors`

- `tasks`: which instances run which background task ([`server.md`](server.md#declaring-which-instance-does-what)).
  `tasks_concurrency` (default `5`) caps jobs one instance runs at once.
- `cors.allowed_origins`: web client origins allowed to call the API. Default `[]`.

## Per-instance file

| Key                           | Default     | Notes                                                 |
| ----------------------------- | ----------- | ----------------------------------------------------- |
| `instance.name`               | `main`      | Unique; used in `tasks` and in the instance registry. |
| `instance.roles`              | `[all]`     | See [`server.md`](server.md#worker-roles).            |
| `instance.listen.port`        | `8080`      |                                                       |
| `instance.listen.bind`        | `[0.0.0.0]` |                                                       |
| `instance.listen.path`        | `null`      | Unix socket instead of a port; `mode` (`0660`).       |
| `instance.heartbeat_interval` | `10s`       | Registry heartbeat in Redis.                          |
| `instance.logging`            | inherited   | Override `observability.logging` for this instance.   |

## Deliberately absent

| Option found in other chat / sync servers          | Why Moneta has none                                                     |
| -------------------------------------------------- | ----------------------------------------------------------------------- |
| Guest access                                       | Every participant needs keys and a signed identity.                     |
| Phone-number identifiers, identity servers         | Email is private, usernames are the only lookup.                        |
| URL previews generated by the server               | The server would see the links users share.                             |
| Server-side search, user directory listing         | The server cannot read content; usernames are exact-match only.         |
| Push with message content                          | INVARIANT #20.                                                          |
| Per-space content retention policies on the server | The server cannot tell what a record is; retention is a client feature. |
| Public room / space directory                      | All spaces are private and end-to-end encrypted.                        |
| Usage statistics reporting                         | Privacy; metrics stay on the operator's own endpoint.                   |
| Configuration through environment variables        | INVARIANT #25.                                                          |
