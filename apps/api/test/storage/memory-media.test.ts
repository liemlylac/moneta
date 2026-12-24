import { describe, expect, it } from 'vitest';
import { objectId } from '../../src/storage/keys.js';
import { createMemoryStorage } from '../../src/storage/memory/index.js';
import { mediaSuite } from './conformance/media.js';

mediaSuite(createMemoryStorage);

describe('object ids', () => {
  const id = '00000000-0000-7000-8000-000000000001';

  it('accepts a canonical UUID only', () => {
    expect(objectId(id)).toBe(id);
    for (const value of ['', 'object', id.toUpperCase().replace('0', 'A'), `${id} `, 1]) {
      expect(() => objectId(value)).toThrow();
    }
  });
});
