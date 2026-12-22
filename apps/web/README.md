# apps/web

Static SPA shell (Vite, plain DOM). The API server never serves it (INVARIANT #18).

```bash
pnpm -F @moneta/web dev    # http://127.0.0.1:5173, developer screens enabled
pnpm -F @moneta/web build  # static output in dist/, empty shell
```

Navigation and state live in memory only. Styled screens come in Phase 7.
