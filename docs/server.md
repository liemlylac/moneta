# Server (v2)

The reference server `apps/api`: configuration, worker roles, scaling, storage, push and federation.
It is one image that runs everything in one process for a small self-hoster, or
as many specialised instances for a large deployment such as the public instance.

## What the server is trusted for

Availability only. It stores ciphertext, allocates `seq`, relays notifications and enforces access
and abuse limits. Clients verify every record, key and membership themselves and warn when the
server's answers do not hold up ([`client-verification.md`](client-verification.md)); the server's
checks (DPoP, membership, signature, caps, current epoch) are abuse control, and no client decision
depends on them. A push refused by an epoch or transition rule is still kept as a stub
([sync-protocol § Push](sync-protocol.md#push)). A server bug or a hostile operator can delay, drop
or refuse data, which clients detect; it cannot make a client accept a forged, altered, rolled-back
or hidden record unnoticed: a record served only as a stub shows as withheld. The server stores a
record's signed `format` as given and accepts a value it does not know, except in a transition's
`epoch` record, which it must read ([crypto-spec § Record format](crypto-spec.md#record-format)). Its
shape check refuses a `format` of 0 or outside 1..32767.

## Configuration

D19. Deployment identifiers are **configuration, never code**, and configuration is **YAML files**
not environment variables.

| File                                        | Holds                                                                                                                                     |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `moneta.yaml` (server, `--config <path>`)   | `server_name`, `public_base_url`, storage, Redis, object storage, registration, SSO, email, `outbound` allow-lists, limits, `tasks`, CORS |
| `workers/<name>.yaml` (one per instance)    | `instance: { name, roles, listen }`                                                                                                       |
| `pusher.yaml` (push gateway, own domain)    | listen address, APNs / FCM credentials per app ID                                                                                         |
| `apps/mobile/config/<profile>.yaml`         | iOS bundle ID, Android application ID, Apple Team ID, CloudKit container, Google client IDs, URL scheme, default server, `pusher_url`     |
| `config.yaml` next to the web/desktop build | default server, allowed servers, URL scheme — read at runtime, so self-hosters change it without rebuilding                               |

- Each file is validated with a Zod schema at startup (build time for mobile). An unknown key or a
  missing required value stops the process with a clear message.
- Secrets (DB password, SSO secrets, APNs/FCM keys, signing keys) may be inline or given as `*_path`
  fields pointing at files, so Docker / Kubernetes secrets can be mounted.
- The repo ships `*.example.yaml` with placeholders only; real files are git-ignored.
- Several `--config` files are merged in order (shared file first, instance file last).
- **`server_name` is configurable but immutable once used.** The server stores it in the database on
  first start and refuses to start if the YAML value later differs. To move hosts, keep
  `server_name` and change `public_base_url`; discovery at
  `https://<server_name>/.well-known/moneta/server` delegates to the API host.
- Every key, its default and whether it reloads without restart: [`configuration.md`](configuration.md).
- The Docker image generates a starter `moneta.yaml` (with a fresh server key) on first run if none
  is mounted.

Values still to fill in per deployment (Phase 10): `server_name`, bundle / application IDs, CloudKit
container, SSO client IDs, push credentials.

## Worker roles

D21. Every endpoint belongs to exactly one role and its path prefix; a reverse proxy (Caddy, nginx,
Traefik) routes by prefix. Roles never call each other over HTTP. See the
[client API catalogue](client-api.md) for each route, its owner and its wire contract.

| Role                | Owns (prefix under `/_moneta/client/v1/`)                                                                                                                            | Scales with                       |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| `generic`           | `auth/*`, `sso/*`, `devices/*`, `pushers/*`, `users/*`, `contacts/*`, `spaces/*` (members, list), discovery, admin API, anything unclaimed; issues WebSocket tickets | requests / users                  |
| `sync`              | `sync/*` — pull/push for `ledger` + `personal` spaces (incl. keyring/membership records), `seq` allocation                                                           | record volume                     |
| `messages`          | `messages/*` — newest-first pull / push for `chat` spaces; **same code module as `sync`**                                                                            | message rate                      |
| `realtime`          | `realtime` — the **one WebSocket per device**: new-`seq` notifications for all spaces, ephemeral events, presence (D22)                                              | open connections                  |
| `media`             | `media/*` — presign, `local` driver streaming, quotas                                                                                                                | bandwidth                         |
| `keys`              | `keys/*` — key directory, device-link relay, to-device inbox, escrow password check + `pepper` + lockout                                                             | low volume; isolated for security |
| `background`        | no HTTP — task queues (below)                                                                                                                                        | queue depth                       |
| `federation_reader` | Phase 11 — inbound `/_moneta/federation/v1/*`: RFC 9421 signature check, remote key queries, membership and record exchange                                          | inbound S2S traffic               |
| `federation_sender` | Phase 11 — outbound S2S queues per destination, batching, retry with backoff                                                                                         | number of remote servers          |

The exact `POST /realtime/ticket` route belongs to `generic`.

Why this split:

- `messages` is its own route group and pool because chat writes far more often than a ledger, but it
  shares the `sync` module: both are "signed records in a space with a `seq`"; two implementations
  would drift.
- WebSockets are not in `sync` or `messages`: a device would hold two sockets and presence a third.
  Long-lived connections scale on memory and connection count, not DB work — hence `realtime`.
- Push fan-out is not in `messages`: ledger writes notify too, and a slow push provider must not
  block a write. Writes enqueue; `background` delivers.
- `keys` is separate for **isolation, not load**: escrow `pepper`, escrow lockout and the key directory
  get their own process and storage credentials.
- Keyring and membership records stay in `sync` / `messages` because they need the space's `seq`
  order; `keys` owns per-user and per-device material only.

### Declaring which instance does what

The shared `moneta.yaml` declares which instances run which task; a
small per-instance file says who the process is.

```yaml
# moneta.yaml — shared by every instance
server_name: example.com
public_base_url: https://moneta.example.com
storage: { driver: postgres, ... }
redis: { ... }

# Which instances run which background task. Several names = they share the load.
tasks:
  push_delivery: [background-1, background-2] # queue consumers, in parallel
  outbox: [background-1, background-2] # cross-partition index updates
  email: [background-1]
  tombstone_purge: [background-2] # periodic; scheduled once, run by one of these
  quota_recount: [background-2]
  media_purge: [media-1]
  federation_send: [fed-sender-1, fed-sender-2] # Phase 11, sharded by destination
# Unlisted tasks default to every instance with the `background` role (or `all`).
```

```yaml
# workers/sync-3.yaml — one per instance
instance:
  name: sync-3
  roles: [sync]
  listen: { port: 8081 }
```

```bash
moneta --config moneta.yaml --config workers/sync-3.yaml
```

Without an `instance` block the process runs `roles: [all]` and every task — the default for small
self-hosters.

| Task              | Does                                                                   | Kind     |
| ----------------- | ---------------------------------------------------------------------- | -------- |
| `push_delivery`   | Calls each device's registered pusher with a content-free notification | queue    |
| `outbox`          | Applies cross-partition index updates (e.g. `user_spaces`)             | queue    |
| `email`           | Verification and notification mail                                     | queue    |
| `tombstone_purge` | Removes rows deleted more than 90 days ago                             | periodic |
| `quota_recount`   | Recomputes storage quotas                                              | periodic |
| `media_purge`     | Purges uploads not completed within `media.unused_upload_expiry`       | periodic |
| `federation_send` | Phase 11 — outbound S2S delivery                                       | queue    |

At start each instance registers `{ name, roles, tasks, version }` in Redis with a heartbeat. The
admin API lists live instances, and the server logs a warning when a task has no live instance (for
example, nobody is delivering push).

### N instances per role

| Role                                                                | How N instances share the load                                                                                                                       |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `generic`, `sync`, `messages`, `media`, `keys`, `federation_reader` | Stateless; the proxy round-robins. Concurrency is handled in storage (conditional writes, per-space `seq` counter), not by pinning requests.         |
| `realtime`                                                          | Any instance takes any socket; on reconnect the client re-subscribes and pulls from `last_seq`. Deploys drain sockets gradually.                     |
| `background`                                                        | Every listed instance consumes the task's queue in parallel; jobs are idempotent. Periodic tasks are scheduled once per period through a Redis lock. |
| `federation_sender`                                                 | Destinations sharded `hash(destination) mod N` over the instances in `tasks.federation_send`, so one destination's queue stays ordered.              |

No single-writer instance is needed: ordering comes from the storage layer (per-space atomic `seq`)
and from Redis.

### Coordination

Never direct worker-to-worker HTTP.

- The storage layer is the only durable state.
- Redis (sharded pub/sub) carries: new-`seq` from `sync` / `messages` to `realtime`; ephemeral events
  and presence between `realtime` instances; device revocations (also persisted, checked on every
  request and on open sockets); DPoP nonce and `jti` caches; rate limits. Nothing in Redis is the
  only copy of durable state.
- Task queues are BullMQ; consumers are declared in `tasks`.
- No "main process": a role going down takes down only its own endpoints. If `realtime` is down,
  clients poll.

### Least privilege

Each role uses its own storage credentials, granted only its ports (Postgres adapter: its own
Postgres role, granted only its tables):

- `media` cannot read `records`;
- `keys` cannot read `records` or `spaces`;
- `sync` / `messages` cannot read OPAQUE records or escrow `pepper`;
- `realtime` reads only the membership index (to authorise subscriptions) and writes nothing.

## Unversioned routes

Three routes sit outside `/_moneta/client/v1/`, all owned by the `generic` role, none with
authentication. The API server has no other route outside that prefix
(`/_moneta/federation/v1/` is reserved for Phase 11). The contract for implementers is
[`spec/unversioned-routes.v1.md`](../spec/unversioned-routes.v1.md).

| Route                            | Status and body                                                              | Cache and CORS headers                                                 | With `server.disabled` |
| -------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ---------------------- |
| `GET /_moneta/health`            | 200 `{"status":"ok"}`                                                        | none                                                                   | unchanged              |
| `GET /.well-known/moneta/server` | 200 [discovery document](identity-and-auth.md#discovery-document)            | `Cache-Control: public, max-age=300`, `Access-Control-Allow-Origin: *` | unchanged              |
| `GET /`                          | 302 to `server.web_client_url`, empty body; 404 `not_found` when it is unset | `Location` on the 302; no cache header                                 | 503 `disabled`         |

- For an origin in `cors.allowed_origins`, health, `GET /` and every error carry the CORS headers of the client API.
- Health is liveness only: it checks neither storage nor Redis.
- With `server.serve_discovery: false` the discovery route answers 404 `not_found`.
- `HEAD` answers as `GET` without a body. Other methods and a trailing slash are 404 `not_found`;
  a CORS preflight is answered only for an origin in `cors.allowed_origins`.
- An instance without the `generic` role answers 404 `not_found` on all three, so a proxy sends
  them to `generic` instances.
- Maintenance answers 503 `disabled` with `disabled_message` and `Retry-After: 300`
  ([errors](sync-protocol.md#errors)). It also replaces every 404 above.
- Every response carries `X-Request-Id` (`server.request_id_header`).

## Scaling

D20. Every tier scales horizontally.

| Tier            | State                                                                           |
| --------------- | ------------------------------------------------------------------------------- |
| Server roles    | none — `generic`, `sync`, `messages`, `media`, `keys`                           |
| WebSockets      | `realtime`, one socket per device; Redis sharded pub/sub                        |
| Background jobs | BullMQ queues, consumed by the instances that `tasks` lists                     |
| Pusher          | separate service on its own domain; one instance, stateless, can add more       |
| Object storage  | S3-compatible; attachments never pass through server instances (presigned URLs) |
| Database        | sharded by `space_id` / `user_id` (below)                                       |

**Database — shard-ready from the first migration**, so one schema runs on one Postgres (self-hosters)
and on Citus (public instance):

- Two shard keys. **`space_id`**: `spaces`, `space_members`, `records`. **`user_id`**: `users`,
  `devices`, `device_certs`, `refresh_tokens`, `user_spaces`, contacts, push targets, key directory,
  escrow. Lookup tables (`usernames`, `email_hashes`) are keyed by their own value; server config is
  a reference table.
- Every primary key and unique constraint includes the shard key: `records (space_id, record_id)`,
  `records (space_id, seq)`, `record_stubs` and `push_refusals`
  `(space_id, record_id, version, author_device_id)`, `devices (user_id, device_id)`. Foreign keys
  only between tables with the same shard key, or to reference tables. No FK from `records` to
  `users`.
- Hot paths touch one shard: pull/push by `space_id`, auth by `user_id`, "list my spaces" by
  `user_id` through `user_spaces`.
- `seq` is allocated per space (`UPDATE spaces SET next_seq = next_seq + n … RETURNING` in Postgres);
  contention exists only inside one space.
- Citus enforces only uniqueness that includes the distribution column — the rules above satisfy
  that. RLS on distributed tables is verified in the Phase 3a′ spike; RLS is defence in depth only.
- Read replicas for pulls; PgBouncer for connection pooling. Redis Cluster on the public instance.

**Done when:** a load test shows linear throughput gain when adding instances of a role and Citus
workers, for sync push/pull, messages, `realtime` connections and presence fan-out.

## Storage ports

D23. Domain code never talks to a database. It talks to **storage ports** (repository interfaces);
adapters implement them. v1 ships `postgres` (Drizzle) and `in-memory` (tests). A NoSQL adapter
(ScyllaDB/Cassandra, DynamoDB, MongoDB) can be added later without touching domain code, but is not
built until there is a reason. The sharding rules above are what make this realistic: every access is
already addressed by a partition key, which is the NoSQL data model.

**Rules for every port operation**

1. **One partition per operation.** Each call is keyed by `space_id`, `user_id` or another explicit
   key (`username`, `email_hash`). No joins, no scans, no ad-hoc filters in request paths.
   The first accepted genesis push creates its space's row in that space's partition
   (insert-if-absent); no other call creates a space.
2. **Atomic only inside one partition.** Allowed primitives, available in SQL and in the main NoSQL
   stores: conditional put / insert-if-absent, compare-and-set on a version, atomic increment, range
   read by clustering key (`seq` ascending, or descending for chat).
3. **Cross-partition changes go through an outbox**, never a multi-partition transaction. The
   authoritative write (e.g. `space_members` in the space partition) and an outbox entry are written
   together; the `outbox` task updates derived indexes (e.g. `user_spaces` in each user's partition)
   idempotently. Authorisation always reads the authoritative partition, so a lagging index can only
   delay a list, never grant access.
4. **No database feature as a correctness mechanism.** RLS, foreign keys, triggers and DB sequences
   may exist in the Postgres adapter as defence in depth; the domain is correct without them.
5. **Expiry and purge are explicit.** TTL-like data (tombstones after 90 days, caches) is purged by a
   task through a port method, so an adapter can map it to native TTL or a job.

**Ports (first cut)**

| Port              | Partition key                           | Key operations                                                                                                                                 |
| ----------------- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `Records`         | `space_id`                              | insert by `record_id` (LWW row, stubs, refusal reasons), allocate `seq` range, range-read by `seq` asc/desc, purge                             |
| `Spaces`          | `space_id`                              | insert-if-absent (first accepted genesis push), membership CAS, current epoch, `next_seq` counter                                              |
| `UserSpaces`      | `user_id`                               | add / remove index entry (outbox-driven), list                                                                                                 |
| `Users`/`Devices` | `user_id`                               | OPAQUE record, devices, device certs, refresh-token family CAS, revocation                                                                     |
| `Lookups`         | `username` / `email_hash` / `object_id` | insert-if-absent, delete, get → `user_id`                                                                                                      |
| `Keys`            | `user_id`                               | UMK/UEK public keys, backup blob, to-device inbox (mailbox per device or link offer), escrow active pair, up to 3 pending, attempt counter CAS |
| `Media`           | `user_id`                               | object metadata, quota counter; `object_id` → `user_id` lookup written before the object                                                       |
| `Outbox`/`Jobs`   | partition of the source write           | append with the source write, claim, ack                                                                                                       |

Cross-signatures live in encrypted `cross_sign` records in the signer's personal space.

Initial key upload and device enrollment use one user-partition port operation for the public keys,
backup blob and certificate. Signed device revocation updates device access and the directory in
one user-partition operation. See [the catalogue](client-api.md#directory-and-backup).

**Conformance suite**: one test suite per port, run against every adapter (`in-memory`, `postgres`,
Citus, any later NoSQL adapter). An adapter is accepted only when it passes, including concurrency
tests: two pushes of the same `record_id`, parallel `seq` allocation, refresh-token reuse race,
escrow attempt-counter race.

**Cost, stated honestly**: the outbox makes some lists eventually consistent (normally
milliseconds), and some things that would be one SQL transaction become two steps. That is the price
of keeping NoSQL possible; Citus rewards the same discipline, so the price is paid once.

## Outbound requests

Every HTTP request the server makes to another host goes through **one outbound client** in
`apps/api`, and every such request has a **purpose**. Each purpose has its own domain allow-list in
`moneta.yaml`; a host that is not on the list for that purpose is refused before any connection is
made. Path and scheme checks still apply on top, but the allow-list is the main control.

```yaml
# moneta.yaml
outbound:
  pusher: # push_delivery; also checked when a client registers a pusher URL
    allow: [push.moneta.liemlylac.com] # provisional official pusher
  federation: # Phase 11 — outbound S2S and remote lookups; inbound servers too
    allow: [] # empty = federation off
  sso: # OIDC discovery, JWKS, token endpoints
    allow: [] # hosts of enabled providers are added automatically
  object_storage: # server calls to the S3 endpoint
    allow: [] # the host of media.s3.endpoint is added automatically
  error_reporting: # error reporter
    allow: [] # the host of observability.error_reporting.dsn is added automatically
  # new purposes are added here as features need them
```

| Purpose           | Used by                                                        | Default                                                                                          |
| ----------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `pusher`          | `push_delivery`, pusher registration                           | the official pusher domain (from config)                                                         |
| `federation`      | `federation_sender`, remote username / key lookups, inbound    | empty — federation off                                                                           |
| `sso`             | ID-token key fetches (JWKS), browser OIDC flow                 | hosts of the enabled providers (Google, Apple, a configured OIDC issuer)                         |
| `captcha`         | CAPTCHA verification at sign-up                                | the configured provider's verify host                                                            |
| `object_storage`  | `s3` driver: size check at completion, deletion, `media_purge` | the host of `media.s3.endpoint`, added automatically                                             |
| `error_reporting` | error reporter                                                 | empty — off; the host of a configured `observability.error_reporting.dsn` is added automatically |

**Matching**

- An entry is an exact host (`push.example.com`), a subdomain wildcard (`*.example.com`, which does
  not match `example.com` itself), or `"*"` = any public host. An optional port (`host:8448`);
  otherwise 443.
- Hosts are lowercased and IDNA-normalised before matching; IP literals never match a name entry.
- Empty list = the purpose is disabled, with a clear error to the client where one applies (for
  example "this server does not accept that pusher").
- A purpose that is not declared does not exist: code cannot make an outbound request for a purpose
  the config does not know.
- `object_storage` covers the server's own calls only; clients use presigned URLs. With
  `force_path_style` off, the automatic host is the bucket's host under the endpoint. The `local`
  driver makes no outbound call.

**Rules applied after the allow-list**, for every purpose:

- `https` only; the path must be the one the spec defines for that purpose (e.g.
  `/_moneta/push/v1/notify`, `/_moneta/federation/v1/…`). For `object_storage`, only objects of
  the configured bucket. For `error_reporting`, only the Sentry-compatible envelope endpoint of
  the configured DSN project (`/api/<project_id>/envelope/`).
- The resolved IP is checked at connection time: loopback, private, link-local and other non-public
  ranges are refused, even for an allowed name (stops DNS rebinding). A purpose may set
  `allow_private_networks: [<CIDR>]` for an internal deployment, e.g. a pusher or MinIO on the LAN.
- No redirects followed, short timeout, response size limit, back-off per destination host so one
  slow host does not delay others.
- A call is logged with `purpose`, `status`, `duration_ms` and `reason` (INVARIANT #3) and counted in
  metrics, labelled with the purpose, the matched allow-list entry and the status class. Neither
  carries the real host.

Where user input supplies the URL (a pusher URL at registration, a `server_name` in a remote
username), the check runs both when it is accepted and when it is called, so a config change takes
effect on existing registrations.

## Push gateway

D17. APNs / FCM credentials belong to the app publisher, so a Moneta server — the public instance or
a self-hosted one — cannot push to the official app directly. A separate **pusher** does it.

### The pusher is its own service

- `apps/pusher` is a separate app and image, not a server role. It runs as **one instance on its own
  domain** (official: `push.moneta.liemlylac.com`, provisional) and holds only the APNs / FCM
  credentials (`pusher.yaml`). It keeps no state, so more instances can be put behind a load balancer
  later without changes.
- Moneta servers never host it and never hold push credentials.
- Self-hosters who build their own app run their own pusher with their own credentials, and point
  their app build at it.

### Registration: the client tells its server which pusher to use

The pusher URL is part of the **client** build configuration (`pusher_url` in
`apps/mobile/config/<profile>.yaml`), not the server's. On login, and whenever the OS push token
changes, the client registers a push target with its Moneta server using the
[pusher endpoints](client-api.md#pushers).

- One target per device. The server stores `{ device_id, pusher_url, app_id, kind, push_token }`
  in the user's partition (`Users`/`Devices` port) and replaces it on re-registration.
- The client removes the target on logout. Revoking a device deletes its target too.
- UnifiedPush uses an allow-listed Moneta gateway and its opaque destination reference,
  as specified by the [notify contract](client-api.md#push-gateway).

### Notify: the server calls the pusher the client registered

1. A write that should notify (new message, new transaction in a shared wallet, invite, contact
   request) enqueues a job; the write does not wait for push.
2. The `push_delivery` task loads the recipients' push targets and calls the
   [notify API](client-api.md#push-gateway) at each target's registered URL.
3. The device wakes and pulls in an iOS Notification Service Extension or Android handler.
   The keys it needs are shared through a keychain access group or app-private storage.

The notify API is part of `spec/`, so a self-hoster's pusher and the official one are interchangeable.

### Which pushers a server accepts

A pusher URL comes from the client, so the server accepts and calls it only if its host is on the
`outbound.pusher` allow-list ([Outbound requests](#outbound-requests)). A registration for another
host is refused with a clear error. A self-hoster whose own app build uses their own pusher adds its
domain to the list; the public instance lists the official pusher and any pushers it chooses to
trust.

### What each party sees

- The pusher sees push tokens, timing and which Moneta server sent each notification — never content
  or spaces.
- The Moneta server sees which pusher each device uses.
- Ephemeral events and presence are never pushed; while the app is open, the WebSocket replaces
  push.

## Federation

D10 now, runtime in Phase 11. Decided today so no data migration is needed later:

- `(user_id, server_name)` everywhere a user is referenced; `spaces.home_server`.
- The server signing key exists from day one; S2S requests will use HTTP Message Signatures
  (RFC 9421). Path prefix `/_moneta/federation/v1/` is reserved.
- All trust is end-to-end (UMK signatures, signed records), so a remote server is no more trusted than
  the local one — federation adds transport, not cryptography.
- Model: each space has one **home server** that owns its `seq`; members on other servers reach it
  through their own server. No replicated event graph — a ledger with per-record LWW does not
  need one.
- Roles `federation_reader` and `federation_sender` (above); remote username lookup and key queries;
  cross-server contact requests and space membership.
- Which servers this server federates with is the `outbound.federation` allow-list: outbound
  requests go only to listed servers, and `federation_reader` refuses requests signed by a server
  that is not listed. Empty (the default) = federation off; `"*"` = open federation.

## Deployment

- **Small self-hoster**: one Docker image + `docker-compose.yml` (Postgres, Redis), `roles: [all]`,
  object storage driver `s3` (S3 / R2 / MinIO) or `local` disk. Migrations run automatically.
- **Split deployment**: one compose service (or Kubernetes deployment) per role, N replicas each,
  Caddy / nginx routing by prefix; a worker deployment guide (proxy routes, sizing per role) ships in
  Phase 10.
- **Registration**: on/off and token-only sign-up in `registration` ([`configuration.md`](configuration.md#registration)); admin CLI for tokens, users, instances.
- **Logging**: only the identifiers and operational fields listed in INVARIANT #3, through
  `safeLog()`, which drops any other field and any operational value of the wrong form; metadata-only
  audit table; scrubbed telemetry.
- **Public instance** (`moneta.liemlylac.com`, provisional): exactly the self-hostable build — no
  private features — on Citus, Redis Cluster and S3, with the pusher; open registration with
  anti-abuse (rate limits, email verification, optional attestation signal), per-user storage quotas,
  Terms and privacy policy, account deletion, status page, backups. Launch only in Phase 10.
