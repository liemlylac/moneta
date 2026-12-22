# Moneta API

Run `pnpm -F @moneta/api dev` from the repository root. The NestJS app uses Fastify.
Check the generic worker with `GET http://localhost:8080/_moneta/health`. The health route is
provisional until P2b-15b writes it into the spec at the end of Phase 2b.

`dev` loads the TypeScript sources with `@swc-node/register`; no build step is needed.

[Server configuration](../../docs/configuration.md) uses YAML. Until configuration loading is
wired in, the development entry point passes the default port 8080 directly.

The API never serves code that touches E2EE keys (invariant #18). Host the web client separately.
