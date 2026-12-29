import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    {
      name: 'react-native-test-shim',
      enforce: 'pre',
      resolveId(id) {
        if (id === 'virtual:react-native-test-shim') return '\0react-native-test-shim';
      },
      load(id) {
        if (id === '\0react-native-test-shim') {
          return 'export const Button = "Button", Text = "Text", View = "View";';
        }
      },
    },
  ],
  test: {
    environment: 'node',
    alias: { 'react-native': 'virtual:react-native-test-shim' },
    include: ['test/*.test.ts', 'test/e2e/**/*.test.ts'],
  },
});
