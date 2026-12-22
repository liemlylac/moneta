# @moneta/keystore-web

Use `openIdbStore({ dbName, storeName })` with a dedicated database per store.
The object store name defaults to `keys` and must stay the same on reopen.
Call `close()` to release the connection.

Persist only wrapped key material, non-extractable keys and public metadata: extractable
secret/private keys are refused, but callers must wrap sensitive bytes and validate reads.
Open failures reject with `KeyStoreUnavailableError`. The in-memory store is
available to tests through `@moneta/keystore-web/testing` only.
