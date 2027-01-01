import { sessionFamilySuite } from './conformance/session-family.js';
import { createMemoryStorage } from '../../src/storage/memory/index.js';

sessionFamilySuite(() => {
  const handle = createMemoryStorage();
  return {
    devices: handle.storage.devices,
    users: handle.storage.users,
    reset: async () => {},
  };
});
