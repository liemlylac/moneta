import { generateUserKeys } from '@moneta/crypto';
import { expect, it, vi } from 'vitest';
import { createContacts } from '../src/client/contacts.js';
it('rejects malformed and foreign handles locally', async () => {
  const call = vi.fn();
  const ownUser = { userId: 'u_alice', serverName: 'a.example' };
  const api = createContacts({ ownUser, keys: generateUserKeys(), call } as unknown as Parameters<
    typeof createContacts
  >[0]);
  for (const bad of ['@Bob:other.example', '@Bob:a.example:extra', 'Bob'])
    await expect(api.lookup(bad)).rejects.toThrow();
  expect(call).not.toHaveBeenCalled();
});
