import { describe, expect, it } from 'vitest';
import { advanceProgress, type ProgressEvent, type ProgressState } from './progress.js';

const run = (events: ProgressEvent[], state: ProgressState = new Map()) =>
  events.reduce(advanceProgress, state);

const start = (spaceId: string, total?: number): ProgressEvent =>
  total === undefined ? { type: 'start', spaceId } : { type: 'start', spaceId, total };
const work =
  (type: 'received' | 'checked') =>
  (spaceId: string, count: number): ProgressEvent => ({ type, spaceId, count });
const received = work('received');
const checked = work('checked');
const complete = (spaceId: string): ProgressEvent => ({ type: 'complete', spaceId });

describe('advanceProgress', () => {
  it('replays 50,000 items in batches, rejected ones counted as checked work', () => {
    let state = run([start('a', 50_000)]);
    for (let batch = 0; batch < 100; batch += 1) {
      // 497 accepted and 3 rejected entries per page.
      state = run([received('a', 500), checked('a', 497), checked('a', 3)], state);
    }
    state = run([complete('a')], state);
    expect(state.get('a')).toEqual({
      downloaded: 50_000,
      checked: 50_000,
      total: 50_000,
      complete: true,
    });
  });

  it('keeps an unknown total absent', () => {
    const state = run([start('a'), received('a', 500), checked('a', 497)]);
    expect(state.get('a')).toEqual({ downloaded: 500, checked: 497, complete: false });
  });

  it.each([undefined, 0])('completes an empty space with total %s', (total) => {
    expect(run([start('a', total), complete('a')]).get('a')?.complete).toBe(true);
  });

  it('counts interleaved spaces separately and resets one', () => {
    const state = run([
      start('a'),
      start('b', 10),
      received('a', 3),
      received('b', 10),
      checked('a', 1),
      checked('b', 10),
      complete('b'),
    ]);
    expect(state.get('a')).toEqual({ downloaded: 3, checked: 1, complete: false });
    expect(state.get('b')?.complete).toBe(true);
    const reset = run([{ type: 'reset', spaceId: 'a' }], state);
    expect(reset.has('a')).toBe(false);
    expect(state.has('a')).toBe(true);
    expect(reset.get('b')).toBe(state.get('b'));
    expect(run([start('a')], reset).get('a')?.downloaded).toBe(0);
    expect(run([{ type: 'reset', spaceId: 'none' }]).size).toBe(0);
  });

  it.each([-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])('rejects the count %s', (bad) => {
    const state = run([start('a'), received('a', 5)]);
    expect(() => run([start('b', bad)])).toThrow(RangeError);
    expect(() => run([received('a', bad)], state)).toThrow(RangeError);
    expect(() => run([checked('a', bad)], state)).toThrow(RangeError);
  });

  it('rejects over-counting', () => {
    expect(() => run([start('a', 5), received('a', 6)])).toThrow(RangeError);
    expect(() => run([start('a'), received('a', 5), checked('a', 6)])).toThrow(RangeError);
    expect(() =>
      run([start('a'), received('a', Number.MAX_SAFE_INTEGER), received('a', 1)]),
    ).toThrow(RangeError);
  });

  it('rejects completing with work left', () => {
    expect(() => run([start('a'), received('a', 1), complete('a')])).toThrow('work left');
    expect(() => run([start('a', 2), received('a', 1), checked('a', 1), complete('a')])).toThrow(
      'work left',
    );
  });

  it('rejects events for a space with no sync in progress', () => {
    const done = run([start('a'), complete('a')]);
    for (const event of [received('a', 0), checked('a', 0), complete('a')]) {
      expect(() => run([event])).toThrow('no sync in progress');
      expect(() => run([event], done)).toThrow('no sync in progress');
    }
    expect(() => run([start('a')], done)).toThrow('already started');
  });
});
