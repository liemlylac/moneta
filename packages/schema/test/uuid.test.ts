import { describe, expect, it } from 'vitest';
import { uuidv7 } from '../src/index.js';

const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('uuidv7', () => {
  it('produces a well-formed UUIDv7 (version nibble 7, RFC 4122 variant)', () => {
    expect(uuidv7()).toMatch(UUID_V7_PATTERN);
  });

  it('is monotonically increasing across successive calls, so it sorts by creation order', () => {
    const a = uuidv7();
    const b = uuidv7();
    expect(a < b).toBe(true);
  });
});
