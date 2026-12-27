# Mobile developer shell

Run `pnpm -F @moneta/mobile dev` with an Expo-compatible simulator. Developer builds
display the roadmap's placeholder routes. Production builds render an empty root.

The developer root provides a lazy software key store factory through `DevKeyStore`.
Opening a store needs secure randomness, which the shell does not provide. The
native key store and SQLCipher database opening are deferred to later tickets.

Export both simulator bundles offline:

```sh
CI=1 EXPO_OFFLINE=1 EXPO_NO_TELEMETRY=1 pnpm -F @moneta/mobile bundle
```

Use `--dev` after the bundle command to export the developer build. Bundles are
written to ignored `dist/`. No credentials or server configuration are needed.
