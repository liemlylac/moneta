import type { StorageConfig } from '../config/sections/storage.js';
import type { MetricsRegistry } from '../metrics/counters.js';
import { AlreadyExistsError, UnavailableError } from './errors.js';
import { createMemoryStorage } from './memory/index.js';
import type { Devices } from './ports/devices.js';
import type { Inbox } from './ports/inbox.js';
import type { Keys } from './ports/keys.js';
import type { Lookups } from './ports/lookups.js';
import type { Media } from './ports/media.js';
import type { Outbox } from './ports/outbox.js';
import type { Records } from './ports/records.js';
import type { ServerMeta } from './ports/server-meta.js';
import type { Spaces } from './ports/spaces.js';
import type { UserSpaces } from './ports/user-spaces.js';
import type { Users } from './ports/users.js';
import { createPostgresStorage } from './postgres/index.js';

export type Storage = {
  serverMeta: ServerMeta;
  lookups: Lookups;
  outbox: Outbox;
  records: Records;
  spaces: Spaces;
  users: Users;
  devices: Devices;
  keys: Keys;
  userSpaces: UserSpaces;
  inbox: Inbox;
  media: Media;
};
export type StorageOptions = { roles: string[]; mayMigrate: boolean; metrics?: MetricsRegistry };
export type StorageHandle = { storage: Storage; close(): Promise<void> };
type Factory = (
  config: StorageConfig,
  options: StorageOptions,
) => StorageHandle | Promise<StorageHandle>;

export function createStorageRegistry() {
  const factories = new Map<StorageConfig['driver'], Factory>();
  return {
    register(driver: StorageConfig['driver'], factory: Factory): void {
      if (factories.has(driver)) throw new AlreadyExistsError();
      factories.set(driver, factory);
    },
    async create(config: StorageConfig, options: StorageOptions): Promise<StorageHandle> {
      const factory = factories.get(config.driver);
      if (!factory) throw new UnavailableError('storage adapter not registered');
      return factory(config, options);
    },
  };
}

const registry = createStorageRegistry();
registry.register('memory', () => createMemoryStorage());
registry.register('postgres', createPostgresStorage);

export function createStorage(
  config: StorageConfig,
  options: StorageOptions,
): Promise<StorageHandle> {
  return registry.create(config, options);
}
