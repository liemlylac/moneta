import { expect, it, vi } from 'vitest';
import { createRotations, rotationRedoAllowed } from '../src/client/rotations.js';
import { MemoryTrustStore } from '../src/local/trust-store.js';

it('allows one redo after refusal and one more per newly applied epoch', () => {
  expect(rotationRedoAllowed(1, 1, 2, [])).toBe(true);
  expect(rotationRedoAllowed(2, 1, 2, [])).toBe(false);
  expect(rotationRedoAllowed(2, 2, 2, [])).toBe(true);
  expect(rotationRedoAllowed(3, 2, 3, [])).toBe(false);
  expect(rotationRedoAllowed(3, 3, 3, [])).toBe(true);
});

it('validates space ids even offline and defers work until online', async () => {
  const snapshot = vi.fn(async () => {
    throw new Error('snapshot');
  });
  const runner = createRotations({
    snapshot,
    trust: new MemoryTrustStore(),
    reachable: () => false,
    drain: async () => true,
    beforeEnqueue: async () => {},
  });
  const space = '01890a5d-ac96-774b-bcce-b302499b0000';
  await runner.prepareWrite(space);
  await expect(runner.prepareWrite('bad')).rejects.toThrow();
  await expect(runner.askAdmin('bad')).rejects.toThrow();
  await expect(runner.runObligations('bad')).rejects.toThrow();
  expect(snapshot).not.toHaveBeenCalled();
  await expect(runner.askAdmin(space)).rejects.toThrow('snapshot');
});
