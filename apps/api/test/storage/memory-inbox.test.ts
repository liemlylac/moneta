import { createMemoryStorage } from '../../src/storage/memory/index.js';
import { inboxSuite } from './conformance/inbox.js';

inboxSuite(createMemoryStorage);
