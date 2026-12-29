import type { RecordEnvelope } from '@moneta/crypto';
import { describe, expect, it } from 'vitest';
import { MemoryHeldLinks, type HeldLinks } from '../src/local/held-links.js';

const id = (n: number) => `01890a5d-ac96-774b-bcce-b302299a${String(n).padStart(4, '0')}`;
const row = (spaceId = id(1), recordId = id(2)): RecordEnvelope => ({
  spaceId,
  recordId,
  authorDeviceId: id(3),
  epoch: 0,
  schemaVersion: 1,
  format: 1,
  version: 1,
  devSeq: 1,
  prevHash: new Uint8Array(32),
  nonce: new Uint8Array(24),
  ciphertext: new Uint8Array([17]),
  signature: new Uint8Array(64),
});

export function heldLinksConformance(name: string, create: () => HeldLinks) {
  describe(name, () => {
    it('isolates wallets, copies bytes and atomically replaces or drops rows', async () => {
      const store = create();
      const first = row();
      expect(await store.read(id(1))).toEqual({ revision: 0, rows: [] });
      await store.replace(id(1), 0, [first]);
      await store.replace(id(4), 0, [row(id(4))]);
      first.ciphertext[0] = 0;
      const read = await store.read(id(1));
      expect(read.rows[0]?.ciphertext).toEqual(new Uint8Array([17]));
      read.rows[0]?.ciphertext.fill(0);
      expect((await store.read(id(1))).rows[0]?.ciphertext).toEqual(new Uint8Array([17]));
      await store.replace(id(1), 1, [{ ...row(), version: 2 }]);
      expect((await store.read(id(1))).rows[0]?.version).toBe(2);
      await store.replace(id(1), 2, []);
      expect(await store.read(id(1))).toEqual({ revision: 3, rows: [] });
      expect((await store.read(id(4))).rows).toEqual([row(id(4))]);
    });

    it('rejects duplicates, foreign rows, plaintext, malformed rows and stale writes', async () => {
      const store = create();
      await store.replace(id(1), 0, [row()]);
      for (const rows of [
        [row(), row()],
        [row(id(4))],
        [{ ...row(), payload: 'x' }],
        [{ ...row(), version: 0 }],
        [{ ...row(), nonce: new Uint8Array(1) }],
      ]) {
        await expect(store.replace(id(1), 1, rows)).rejects.toThrow();
      }
      await expect(store.replace(id(1), 0, [])).rejects.toThrow('revision conflict');
      await expect(store.read('bad')).rejects.toThrow();
      expect(await store.read(id(1))).toEqual({ revision: 1, rows: [row()] });
    });

    it('allows one concurrent replacement of a snapshot', async () => {
      const store = create();
      const results = await Promise.allSettled([
        store.replace(id(1), 0, [row()]),
        store.replace(id(1), 0, [row(id(1), id(5))]),
      ]);
      expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect((await store.read(id(1))).revision).toBe(1);
    });
  });
}

heldLinksConformance('memory held links', () => new MemoryHeldLinks());
