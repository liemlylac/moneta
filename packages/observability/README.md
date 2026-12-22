# @moneta/observability

The leak barrier for logs and crash reports. It exists because of INVARIANT #3 in `AGENTS.md`:

> Never log keys, never log ciphertext, never log plaintext payloads.
> Logs may only contain `record_id`, `space_id`, `seq`, `epoch`, `device_id`, `author_device_id`,
> and `timestamp`.

With E2EE, a single log line that accidentally prints `spaceKey` means that user's data is gone —
and there is no way to detect it after the event reaches Sentry. So the rules are written once
here, with tests, instead of being duplicated across three apps and drifting apart.

The package has **no dependency on `@sentry/*`** — it has to run on Node, in the browser and on
Hermes, and those three platforms use three different SDKs. It only defines
`beforeSend`/`beforeBreadcrumb`.

## Two modes, do not mix them up

| Function                        | Mechanism                                            | Used for                                              |
| ------------------------------- | ---------------------------------------------------- | ----------------------------------------------------- |
| `redactContext()` / `safeLog()` | **allowlist** — only the seven fields above pass     | App logging. The default path.                        |
| `scrubEvent()` / `scrubValue()` | **denylist** — blocks by field name and string shape | Third-party SDK events, where the stack trace matters |

The denylist is best-effort: it blocks anything with a suspicious name (`spaceKey`, `ciphertext`,
`amount`), strings that look like long base64/hex, BIP39 recovery codes, and every `Uint8Array`.
But it **cannot guarantee** full coverage — `{ total: 125000 }` carries no signal to detect. That
is why app logging must go through `safeLog()`. ESLint blocks `console.*` in `packages/**` and
`apps/**` so there is no second path.

## Using it in an app

All three apps call it the same way, only the SDK import differs:

```ts
// apps/api    — @sentry/node
// apps/web    — @sentry/nextjs
// apps/mobile — @sentry/react-native
import * as Sentry from '@sentry/node';
import { createSentryOptions } from '@moneta/observability';

Sentry.init(createSentryOptions({ dsn: env.SENTRY_DSN, environment: env.NODE_ENV }));
```

No app may write its own `beforeSend` — change `src/sentry.ts` so all three change together.

Logging:

```ts
import { logger } from '@moneta/observability';

logger.info('record pushed', { space_id: spaceId, record_id: recordId, seq });
// unknown fields are rejected by TypeScript at compile time, and dropped by redactContext at runtime
```

Plugging into each app's real logger:

```ts
import { setLogSink } from '@moneta/observability';
setLogSink(({ level, message, context }) => pino[level](context, message));
```

## What gets stripped from a Sentry event

- `request.data`, `request.headers`, `request.cookies`, `request.query_string` — the body of
  `POST /sync/batch` is ciphertext, and headers carry `Authorization`
- `request.url` — the path is kept, the query string is dropped
- `stacktrace.frames[].vars` — local variables are the easiest place for key material to leak
- breadcrumbs with `category: 'console'` — a transcript of whatever went through `console.*`
- `user.email`, `user.username`, `user.ip_address` — only `id` is kept
- `sendDefaultPii: false`

## Status

Scrubbing layer: done, with tests (`pnpm -F @moneta/observability test`).
Real `Sentry.init()`: not yet — `apps/*` are not scaffolded. Wire it up in Phase 3 (api) and
Phase 5 (web, mobile).
