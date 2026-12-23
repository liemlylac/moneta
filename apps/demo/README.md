# @moneta/demo — browser demo of an end-to-end encrypted shared wallet

A throwaway showcase, not the Moneta client: everything runs in one browser tab, in memory, with a
simulated server. Simplified keyring: one epoch, no member removal or rotation.

## Run

```bash
pnpm install && pnpm -F @moneta/demo dev
```

Open the URL Vite prints (default http://localhost:5173). For a static build:
`pnpm -F @moneta/demo build` writes `apps/demo/dist/`, served by `pnpm -F @moneta/demo preview`.

## Steps

1. **Generate Alice's keys + device** — UMK (Ed25519), UEK (X25519) and a P-256 device key in a
   `MemoryKeyStore`; the device certificate is signed by the UMK.
2. **Create wallet** — a space with one random 32-byte epoch key that stays on Alice's client.
   **Add transaction** — VND, USD, EUR or JPY
   as an integer in the currency's smallest unit (one balance per currency, no conversion), UUIDv7 record id, padded and encrypted with
   XChaCha20-Poly1305 under the full AAD, signed by the device key. **Edit** turns the row into inputs and **Save** writes the next version;
   **Delete** writes a next version that is a signed, encrypted deletion, so the server keeps the record.
3. **Generate Bob's keys + device.**
4. **Share with Bob** — Alice checks Bob's UEK is signed by the UMK she pinned, then seals the
   epoch key to it with HPKE (RFC 9180).
5. **Open the shared wallet** — Bob opens the sealed key and verifies every record: signature →
   device certificate → author's pinned UMK → membership → AEAD, then the rollback guard. Both
   sides show the same balances. From here Bob adds, edits and deletes transactions too, signed by his
   own device, and Alice verifies them.
6. **Compare SAS** — both clients derive 7 emoji / 3 × 4 digits from an ephemeral exchange bound
   to both UMKs; a match marks the other user verified.

The **server panel** shows the exact JSON a Moneta server would see: each stored entry in the v1
wire format (`@moneta/protocol`), byte fields shortened. Clients pull it as a JSON page, check each
entry, and validate the decrypted payload with `@moneta/schema` (transaction payload v2, with `kind`
and `occurredAt`). The attack buttons unlock once Bob has opened the
wallet. Every record on the server can be attacked, also deleted
and injected ones; pick the two records to swap. A flipped byte, two swapped ciphertexts and a record injected from a device claiming to be
Alice are rejected by both clients, which keep showing only verified values. **Serve older** (edit
a record first) is rejected only by a client that already verified the newer version; a reader that
never saw it accepts the older one, so Bob's panel shows a warning while the rollback is active
(EC-32 in `tasks/EDGE-CASES.md`). **Inject malformed entry** adds a row with an unknown key to
every pull page: both clients reject that entry and still read every other record. **Serve older** on a deleted record tries to bring it
back and is refused in the same way. **Restore honest
server** undoes the attacks.
