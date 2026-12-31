import { describe, expect, it } from 'vitest';
import { fromJoinPosition } from '../src/history.js';
import { buildTransition, type KeyringView } from '../src/keyring-writer.js';
import { MemoryKeyStore } from '../src/testing/memory-keystore.js';
import type { UserRef } from '../src/identity.js';

const user = (userId: string, serverName = 'a.example'): UserRef => ({ userId, serverName });

describe('opening snapshot eligibility metadata', () => {
  it('assigns each from-join member a stable one-based bytewise position', () => {
    const members = [user('z'), user('a', 'z.example'), user('a')];
    expect(members.map((member) => fromJoinPosition(members, member))).toEqual([3, 2, 1]);
    expect(fromJoinPosition(members, user('missing'))).toBe(0);
    const unicode = [user('\u{10000}'), user('\uE000')];
    expect(fromJoinPosition(unicode, unicode[0]!)).toBe(2);
    expect(fromJoinPosition(unicode, unicode[1]!)).toBe(1);
  });

  it('rejects a transition that adds a from-join member and removes anyone', async () => {
    const store = new MemoryKeyStore();
    const writerUser = user('inviter');
    const writer = { store, deviceId: '01890a5d-ac96-774b-bcce-b30200000001', user: writerUser };
    const view = {} as KeyringView;
    await expect(
      buildTransition(writer, view, {
        adds: [{ ...user('joiner'), role: 'member', history: 'from-join' }],
        removes: [writerUser],
      }),
    ).rejects.toMatchObject({ code: 'from_join_with_remove' });
  });
});
