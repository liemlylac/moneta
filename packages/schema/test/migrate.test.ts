import { describe, expect, it } from 'vitest';
import { migrate, SCHEMA_VERSION } from '../src/index.js';

describe('migrate', () => {
  it('is a no-op when from === to', () => {
    const payload = { kind: 'transaction', amount: 1 };
    expect(migrate(payload, SCHEMA_VERSION, SCHEMA_VERSION)).toBe(payload);
  });

  it('defaults `to` to the current SCHEMA_VERSION', () => {
    const payload = { kind: 'category', name: 'Food' };
    expect(migrate(payload, SCHEMA_VERSION)).toBe(payload);
  });

  it('throws when asked to migrate from a version with no defined path', () => {
    expect(() => migrate({ kind: 'transaction' }, 1, 2)).toThrow(/no migration path/i);
  });
});
