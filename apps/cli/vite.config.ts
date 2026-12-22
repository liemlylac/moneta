import { defineConfig } from 'vite';

export default defineConfig({
  build: { ssr: 'src/main.ts', target: 'node22', outDir: 'dist', emptyOutDir: true },
  // The workspace packages ship TypeScript, and pnpm hides their dependencies from dist/.
  ssr: { noExternal: true },
});
