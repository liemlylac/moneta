# Moneta protocol

Status: **v1 draft, not frozen**. v1 is frozen in ROADMAP Phase 10; until then anything here may change.

## Files

- `client-api.v1.openapi.json`: client-server API, with discovery and the socket path
- `push-gateway.v1.openapi.json`: server-pusher API
- [`unversioned-routes.v1.md`](unversioned-routes.v1.md): health, discovery and the root redirect

The two JSON files are generated from `packages/protocol`; do not edit them by hand. Run `spec:generate` to write
them and `spec:check` to compare them with the code (`pnpm -F @moneta/protocol <script>`).

## Normative documents

An implementation must also follow these documents: the schemas cannot express signatures, encryption,
ordering or client checks. Where a description says `Further checks, by their error`, the schema alone
accepts too much: the text after it is the error given when the check fails, not the rule itself.

Taken at commit `064d26f`; `git show 064d26f:docs/<file>` shows that version.

- [`docs/crypto-spec.md`](../docs/crypto-spec.md): encryption, signatures, record kinds, JSON forms
- [`docs/sync-protocol.md`](../docs/sync-protocol.md): sync, ordering, errors
- [`docs/client-verification.md`](../docs/client-verification.md): what a client verifies
- [`docs/client-api.md`](../docs/client-api.md): endpoints, sessions, errors, WebSocket messages
