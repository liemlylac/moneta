import { createMemoryStorage } from '../../src/storage/memory/index.js';
import { keysSuite } from './conformance/keys.js';
import { userSpacesSuite } from './conformance/user-spaces.js';

keysSuite(createMemoryStorage);
userSpacesSuite(createMemoryStorage);
