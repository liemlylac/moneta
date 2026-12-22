import { assertSpaceId, checkCommit, emptySpace, LocalStoreError } from './local-store.js';
import type { Change, LocalStore, SpaceData } from './local-store.js';

const isThenable = (v: unknown) =>
  typeof v === 'object' && v !== null && typeof Reflect.get(v, 'then') === 'function';

export class MemoryLocalStore implements LocalStore {
  private readonly spaces = new Map<string, SpaceData>();
  private readonly listeners = new Set<(change: Change) => void>();

  async read(spaceId: string): Promise<SpaceData> {
    assertSpaceId(spaceId);
    return structuredClone(this.spaces.get(spaceId) ?? emptySpace());
  }

  async transact<T>(
    spaceId: string,
    fn: (draft: SpaceData) => T,
    expectedRevision?: number,
  ): Promise<T> {
    await Promise.resolve(); // no await below: each transaction runs to completion, in call order
    assertSpaceId(spaceId);
    const before = this.spaces.get(spaceId) ?? emptySpace();
    if (expectedRevision !== undefined && expectedRevision !== before.revision)
      throw new LocalStoreError('revision_conflict');

    const draft = structuredClone(before);
    const result = fn(draft);
    if (isThenable(result)) throw new LocalStoreError('async_callback');
    checkCommit(spaceId, before, draft);
    const revision = before.revision + 1;
    this.spaces.set(spaceId, structuredClone({ ...draft, revision }));

    // Outside this promise: a listener failure must not report a committed write as failed.
    for (const listener of this.listeners)
      queueMicrotask(() => {
        listener({ spaceId, revision });
      });
    return result;
  }

  subscribe(listener: (change: Change) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }
}
