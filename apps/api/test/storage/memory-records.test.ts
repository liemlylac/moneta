import { expect, it } from 'vitest';
import { spaceId } from '../../src/storage/keys.js';
import { createMemoryStorage } from '../../src/storage/memory/index.js';
import { createMemoryRecords } from '../../src/storage/memory/records.js';
import { recordsSuite } from './conformance/records.js';

recordsSuite(() => {
  const reopen = createMemoryRecords();
  return { records: reopen(), reopen };
});

it('exposes a records port from the memory storage factory', async () => {
  const handle = createMemoryStorage();
  const space = spaceId('00000000-0000-7000-8000-000000000001');
  await expect(handle.storage.records.readRange(space, 0, 10, 'asc')).resolves.toEqual([]);
  await handle.close();
});
