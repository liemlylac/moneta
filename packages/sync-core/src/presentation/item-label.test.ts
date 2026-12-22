import { describe, expect, expectTypeOf, it } from 'vitest';
import { itemLabel, type ItemState } from './item-label.js';

const labels: Record<ItemState, (showHidden: boolean, own: boolean) => string | undefined> = {
  verified: () => undefined,
  pending_key: () => 'waiting for keys',
  hidden: (showHidden) => (showHidden ? 'hidden from me' : undefined),
  superseded: () => undefined,
  skipped: (_showHidden, own) => (own ? 'not applied' : undefined),
  newer_format: () => 'update to read it',
  invalid: () => undefined,
};

describe('itemLabel', () => {
  it.each(Object.keys(labels) as ItemState[])('labels %s', (state) => {
    for (const showHidden of [false, true]) {
      for (const own of [false, true]) {
        expect(itemLabel(state, showHidden, own)).toBe(labels[state](showHidden, own));
      }
    }
  });

  it('covers exactly the seven pipeline states', () => {
    expectTypeOf<ItemState>().toEqualTypeOf<
      'verified' | 'pending_key' | 'hidden' | 'superseded' | 'skipped' | 'newer_format' | 'invalid'
    >();
  });

  it('rejects an unknown state', () => {
    // @ts-expect-error an unknown state must not compile
    expect(() => itemLabel('deleted', true, true)).toThrow('unknown record state');
  });
});
