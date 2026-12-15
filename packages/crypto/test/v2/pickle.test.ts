import { describe, expect, it } from 'vitest';
import { randomBytes } from '@noble/hashes/utils.js';
import {
  pickle,
  PickleError,
  unpickle,
  type PickledKeys,
  type PickleOwner,
} from '../../src/v2/pickle.js';

const pickleKey = randomBytes(32);
const owner: PickleOwner = {
  userId: 'u_abc234',
  serverName: 'example.com',
  deviceId: '01890a5d-ac96-774b-bcce-b302099a8057',
};
const keys: PickledKeys = {
  umkSecret: randomBytes(32),
  uekSecret: randomBytes(32),
  spaceKeys: [
    { spaceId: '01890a5d-ac96-774b-bcce-b302099a8001', epoch: 0, bundle: randomBytes(65) },
    { spaceId: '01890a5d-ac96-774b-bcce-b302099a8002', epoch: 7, bundle: randomBytes(65) },
  ],
};

describe('pickle', () => {
  it('round-trips the user keys and every space key', () => {
    const blob = pickle(pickleKey, keys, owner);
    expect(blob[0]).toBe(0x02);
    expect(unpickle(pickleKey, blob, owner)).toEqual(keys);
  });

  it('round-trips an empty keyring', () => {
    const empty = { ...keys, spaceKeys: [] };
    expect(unpickle(pickleKey, pickle(pickleKey, empty, owner), owner)).toEqual(empty);
  });

  it.each<[string, Partial<PickleOwner>]>([
    ['device', { deviceId: '01890a5d-ac96-774b-bcce-b302099a8058' }],
    ['user', { userId: 'u_abc235' }],
    ['server', { serverName: 'example.org' }],
  ])('fails for another %s', (_, change) => {
    const blob = pickle(pickleKey, keys, owner);
    expect(() => unpickle(pickleKey, blob, { ...owner, ...change })).toThrow(PickleError);
  });

  it('fails with another key, a tampered blob or another version', () => {
    const blob = pickle(pickleKey, keys, owner);
    expect(() => unpickle(randomBytes(32), blob, owner)).toThrow(PickleError);
    const tampered = blob.slice();
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 1;
    expect(() => unpickle(pickleKey, tampered, owner)).toThrow(PickleError);
    const v1 = blob.slice();
    v1[0] = 0x01;
    expect(() => unpickle(pickleKey, v1, owner)).toThrow(PickleError);
  });

  it('refuses malformed keys', () => {
    expect(() => pickle(pickleKey, { ...keys, umkSecret: randomBytes(31) }, owner)).toThrow(
      PickleError,
    );
    const badBundle = { ...keys, spaceKeys: [{ spaceId: 'x', epoch: 1, bundle: randomBytes(64) }] };
    expect(() => pickle(pickleKey, badBundle, owner)).toThrow(PickleError);
  });
});
