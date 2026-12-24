import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { probeResultSchema, probeSqlite } from '../src/wasm.js';
import type { ProbeResult, ProbeSqlite } from '../src/wasm.js';

function fakeSqlite(selectObject: () => unknown) {
  const opened: string[][] = [];
  const close = vi.fn();
  class DB {
    selectObject = selectObject;
    close = close;
    constructor(filename: string, flags: string) {
      opened.push([filename, flags]);
    }
  }
  return { opened, close, load: () => Promise.resolve({ oo1: { DB } }) };
}

describe('probeResultSchema', () => {
  const valid = { version: '3.55.0', echo: 42 };

  it('accepts a SQLite version with the echoed value', () => {
    expect(probeResultSchema.parse(valid)).toEqual(valid);
  });

  it.each([
    ['a malformed version', { ...valid, version: '3.55' }],
    ['a prefixed version', { ...valid, version: 'v3.55.0' }],
    ['a padded version', { ...valid, version: '3.55.0 ' }],
    ['another echo', { ...valid, echo: 41 }],
    ['an extra column', { ...valid, extra: 1 }],
    ['a missing row', undefined],
  ])('rejects %s', (_name, row) => {
    expect(probeResultSchema.safeParse(row).success).toBe(false);
  });
});

describe('probeSqlite', () => {
  it('runs a SELECT on the real module', async () => {
    await expect(probeSqlite()).resolves.toEqual({ version: '3.55.0', echo: 42 });
  });

  it('opens a memory database, without OPFS, and closes it', async () => {
    const sqlite = fakeSqlite(() => ({ version: '1.2.3', echo: 42 }));

    await expect(probeSqlite(sqlite.load)).resolves.toEqual({ version: '1.2.3', echo: 42 });
    expect(sqlite.opened).toEqual([[':memory:', 'c']]);
    expect(sqlite.close).toHaveBeenCalledTimes(1);
  });

  it('closes the database when the query fails', async () => {
    const sqlite = fakeSqlite(() => {
      throw new Error('query failed');
    });

    await expect(probeSqlite(sqlite.load)).rejects.toThrow('query failed');
    expect(sqlite.close).toHaveBeenCalledTimes(1);
  });

  it('rejects an unexpected row and closes the database', async () => {
    const sqlite = fakeSqlite(() => ({ version: '1.2.3', echo: 0 }));

    await expect(probeSqlite(sqlite.load)).rejects.toThrow('echo');
    expect(sqlite.close).toHaveBeenCalledTimes(1);
  });

  it('propagates a module that fails to load', async () => {
    await expect(probeSqlite(() => Promise.reject(new Error('no wasm')))).rejects.toThrow(
      'no wasm',
    );
  });
});

it('types the probe result and its loader', () => {
  expectTypeOf<ProbeResult>().toEqualTypeOf<{ version: string; echo: 42 }>();
  expectTypeOf(probeSqlite).parameter(0).toEqualTypeOf<(() => Promise<ProbeSqlite>) | undefined>();
});
