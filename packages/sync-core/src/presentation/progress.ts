export interface SpaceProgress {
  readonly downloaded: number;
  readonly checked: number;
  readonly total?: number;
  readonly complete: boolean;
}

export type ProgressState = ReadonlyMap<string, SpaceProgress>;

export type ProgressEvent =
  | { readonly type: 'start'; readonly spaceId: string; readonly total?: number }
  | { readonly type: 'received'; readonly spaceId: string; readonly count: number }
  // Accepted and rejected entries alike: this counts work done, not verdicts.
  | { readonly type: 'checked'; readonly spaceId: string; readonly count: number }
  | { readonly type: 'complete'; readonly spaceId: string }
  | { readonly type: 'reset'; readonly spaceId: string };

function assertCount(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError('count must be a non-negative safe integer');
  }
}

function active(state: ProgressState, spaceId: string): SpaceProgress {
  const progress = state.get(spaceId);
  if (!progress || progress.complete) throw new Error('space has no sync in progress');
  return progress;
}

function add(current: number, count: number, limit = Number.MAX_SAFE_INTEGER): number {
  assertCount(count);
  if (count > limit - current) throw new RangeError('count exceeds its limit');
  return current + count;
}

function nextProgress(
  state: ProgressState,
  event: Exclude<ProgressEvent, { type: 'reset' }>,
): SpaceProgress {
  switch (event.type) {
    case 'start': {
      if (state.has(event.spaceId)) throw new Error('space already started, reset it first');
      const started = { downloaded: 0, checked: 0, complete: false };
      if (event.total === undefined) return started;
      assertCount(event.total);
      return { ...started, total: event.total };
    }
    case 'received': {
      const progress = active(state, event.spaceId);
      return { ...progress, downloaded: add(progress.downloaded, event.count, progress.total) };
    }
    case 'checked': {
      const progress = active(state, event.spaceId);
      return { ...progress, checked: add(progress.checked, event.count, progress.downloaded) };
    }
    case 'complete': {
      const progress = active(state, event.spaceId);
      const { downloaded, checked, total = downloaded } = progress;
      if (checked !== downloaded || downloaded !== total) {
        throw new Error('space still has work left');
      }
      return { ...progress, complete: true };
    }
  }
}

export function advanceProgress(state: ProgressState, event: ProgressEvent): ProgressState {
  const next = new Map(state);
  if (event.type === 'reset') next.delete(event.spaceId);
  else next.set(event.spaceId, nextProgress(state, event));
  return next;
}
