import { expect, it } from 'vitest';
import { generateSpaceKey, pickle, PickleError, PICKLE_VERSION, unpickle } from '../src/index.js';

it('exports the version, round trips a pickle, and reports invalid inputs', () => {
  const key = generateSpaceKey();
  const keys = { umkSecret: generateSpaceKey(), uekSecret: generateSpaceKey(), spaceKeys: [] };
  const owner = { userId: 'u_alice', serverName: 'example.org', deviceId: 'device-a' };
  const blob = pickle(key, keys, owner);
  expect(PICKLE_VERSION).toBe(0x02);
  expect(blob[0]).toBe(PICKLE_VERSION);
  expect(unpickle(key, blob, owner)).toEqual(keys);
  expect(() => unpickle(key, blob, { ...owner, deviceId: 'other' })).toThrow(PickleError);
  expect(() => pickle(key, { ...keys, umkSecret: Uint8Array.of() }, owner)).toThrow(PickleError);
});
