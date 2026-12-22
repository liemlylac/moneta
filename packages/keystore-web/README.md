# @moneta/keystore-web

Use `openIdbStore({ dbName, storeName })` with a dedicated database per store.
The object store name defaults to `keys` and must stay the same on reopen.
Call `close()` to release the connection.

Persist only wrapped key material or non-extractable secret/private keys and
their public metadata. Callers must wrap sensitive bytes before writing and
validate values on read. Never store decrypted app data.

Open failures reject with `KeyStoreUnavailableError`. The in-memory store is
available to tests through `@moneta/keystore-web/testing` only.
