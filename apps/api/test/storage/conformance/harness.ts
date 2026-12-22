import { afterEach, beforeEach, describe } from 'vitest';
import type { StorageHandle } from '../../../src/storage/index.js';
import type { OutboxWriter } from '../../../src/storage/ports/outbox.js';
import { lookupsSuite } from './lookups.js';
import { outboxSuite } from './outbox.js';
import { serverMetaSuite } from './server-meta.js';

type Fixture = StorageHandle & { outboxWriter: OutboxWriter };
export type Context = () => Fixture;

export function defineConformance(name: string, factory: () => Fixture | Promise<Fixture>): void {
  describe(name, () => {
    let fixture: Fixture | undefined;
    beforeEach(async () => {
      fixture = await factory();
    });
    afterEach(async () => {
      const current = fixture;
      fixture = undefined;
      await current?.close();
    });
    const ctx = () => {
      if (!fixture) throw new Error('conformance fixture was not initialized');
      return fixture;
    };
    serverMetaSuite(ctx);
    lookupsSuite(ctx);
    outboxSuite(ctx);
  });
}
