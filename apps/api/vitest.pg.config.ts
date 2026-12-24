import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['test/storage/postgres/**/*.test.ts'],
    // Creating a database takes a while on a loaded machine.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
