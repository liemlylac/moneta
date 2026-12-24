import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type SpaceId, spaceId } from '../../../src/storage/keys.js';
import type { UserSpaces } from '../../../src/storage/ports/user-spaces.js';
import type { StorageHandle } from '../../../src/storage/storage.js';
import { alice, bob } from './users.js';

const space = (n: number) => spaceId(`01938c2a-0000-7000-8000-${String(n).padStart(12, '0')}`);

export function userSpacesSuite(factory: () => StorageHandle | Promise<StorageHandle>): void {
  describe('user spaces', () => {
    let handle: StorageHandle;
    let index: UserSpaces;
    beforeEach(async () => {
      handle = await factory();
      index = handle.storage.userSpaces;
    });
    afterEach(() => handle.close());
    const all = (user = alice) => index.list(user, undefined, 100);

    it('adds and removes idempotently, one user at a time', async () => {
      expect(await all()).toEqual([]);
      await index.remove(alice, space(1));
      await Promise.all([1, 2, 1, 2].map((n) => index.add(alice, space(n))));
      await index.add(bob, space(1));
      await index.add(alice, space(1));
      expect(await all()).toEqual([space(1), space(2)]);
      await index.remove(alice, space(1));
      await index.remove(alice, space(1));
      await index.remove(alice, space(3));
      expect(await all()).toEqual([space(2)]);
      expect(await all(bob)).toEqual([space(1)]);
    });

    it('pages in ID order after the cursor', async () => {
      for (const n of [4, 2, 5, 1, 3]) await index.add(alice, space(n));
      expect(await index.list(alice, undefined, 2)).toEqual([space(1), space(2)]);
      expect(await index.list(alice, space(2), 2)).toEqual([space(3), space(4)]);
      expect(await index.list(alice, space(4), 2)).toEqual([space(5)]);
      expect(await index.list(alice, space(5), 2)).toEqual([]);
      await index.remove(alice, space(2));
      expect(await index.list(alice, space(2), 1)).toEqual([space(3)]);
      expect(await index.list(alice, undefined, 0)).toEqual([]);
    });

    it('returns every earlier entry exactly once while others are added', async () => {
      const initial = [2, 4, 6, 8].map(space);
      await Promise.all(initial.map((id) => index.add(alice, id)));
      const seen: SpaceId[] = [];
      // A finite list: adding for every page would keep the pager running for ever.
      const later = [1, 9, 3, 10, 5, 11, 7, 12];
      for (let after: SpaceId | undefined; ; after = seen.at(-1)) {
        const [page] = await Promise.all([
          index.list(alice, after, 2),
          ...later.splice(0, 2).map((n) => index.add(alice, space(n))),
        ]);
        if (page.length === 0) break;
        seen.push(...page);
      }
      expect(seen.filter((id) => initial.includes(id))).toEqual(initial);
      expect(seen).toEqual([...new Set(seen)].sort());
    });

    it.each([-1, 1.5, NaN, Infinity])('refuses the limit %s and keeps the index', async (limit) => {
      await index.add(alice, space(1));
      await expect(index.list(alice, undefined, limit)).rejects.toBeInstanceOf(RangeError);
      expect(await all()).toEqual([space(1)]);
    });
  });
}
