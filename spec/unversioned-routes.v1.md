# Unversioned routes (v1)

Status: **v1 draft, not frozen**. Written by hand, not generated.

The HTTP routes of a Moneta server outside `/_moneta/client/v1/`, at fixed paths so that clients and
load balancers do not depend on an API version. None takes authentication, DPoP or a request body.

## Common rules

- `HEAD` answers as `GET` without a body. Any other method, and a path with a trailing slash, is
  404 `not_found`. A query string is ignored.
- A CORS preflight is answered only for a web origin the server lists; for any other it is 404. A browser
  client therefore sends no header that needs one, because it reads these routes before it knows the server.
- A web origin the server lists gets the CORS headers of the client API on health, `GET /` and every error; other
  origins get none.
- Errors are JSON, `Content-Type: application/json; charset=utf-8`:
  `{ "error": { "code", "message", "retryable" } }`; `message` is not for matching.
- **Maintenance**: health and discovery answer as usual. Every other request, `GET /` included, and
  every request that would be 404, is 503 `disabled` (`retryable: true`) with `Retry-After` in
  seconds (the reference server sends 300).
- A response may carry `X-Request-Id`; a client does not depend on it.

## `GET /_moneta/health`

200, `Content-Type: application/json; charset=utf-8`, body `{ "status": "ok" }`. No cache header.
It says only that the process serves HTTP, not that storage or other services work.

## `GET /.well-known/moneta/server`

200, `Content-Type: application/json; charset=utf-8`, with `Cache-Control: public, max-age=300` and
`Access-Control-Allow-Origin: *`, and without `Access-Control-Allow-Credentials`.

The body is the [discovery document](../docs/identity-and-auth.md#discovery-document); its schema is
the `discovery` operation of [`client-api.v1.openapi.json`](client-api.v1.openapi.json). Top-level
keys that a client does not know are ignored.

A client asks `https://<server_name>/.well-known/moneta/server`, and `apiBase` in the answer names
the API host, which may differ. Whatever serves `server_name` sends the status, body and headers
above. An API host that leaves this to another web server answers 404 `not_found`.

## `GET /`

On the API host:

- with a web client configured: 302, `Location` = its absolute `http:` or `https:` URL, empty body;
- otherwise: 404 `not_found`.

No cache header. The route never serves HTML: the API server does not serve the web client.

## Reference server

`apps/api` serves these routes on instances with the `generic` role only; other instances answer
404 `not_found` (503 `disabled` in maintenance). Settings:
[`docs/configuration.md`](../docs/configuration.md#server); see also
[`docs/server.md`](../docs/server.md#unversioned-routes).
