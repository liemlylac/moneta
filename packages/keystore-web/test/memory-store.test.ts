import { expect, it } from 'vitest';
import * as api from '@moneta/keystore-web';
import { createMemoryStore } from '@moneta/keystore-web/testing';

it('exposes independent memory stores only through testing', async () => {
  expect(api).not.toHaveProperty('createMemoryStore');
  const store = createMemoryStore();
  await store.put('key', null);
  expect(await store.putIfAbsent('key', true)).toBe(false);
  expect(await store.get('key')).toBeNull();
  expect(await createMemoryStore().get('key')).toBeUndefined();
});
