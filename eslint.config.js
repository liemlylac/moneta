import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';

/**
 * This config is not just about style — it is the layer that enforces the INVARIANTS of
 * AGENTS.md mechanically. Violating an invariant must turn CI red, never rely on review alone.
 *
 * Every rule below maps to exactly one invariant. Relaxing a rule relaxes an invariant,
 * so do not disable one to make code pass — fix the code.
 */

/** INVARIANT #2 — every cryptographic operation goes through packages/crypto. */
const CRYPTO_ONLY_IMPORTS = {
  patterns: [
    {
      group: ['@noble', '@noble/*', '@noble/**', '@scure', '@scure/*', '@scure/**'],
      message:
        'INVARIANT #2: crypto primitives may only be called inside packages/crypto. Use @moneta/crypto.',
    },
    {
      group: ['expo-crypto', 'react-native-quick-crypto', 'crypto-js', 'tweetnacl', 'libsodium*'],
      message: 'INVARIANT #2: do not add another crypto library. Use @moneta/crypto.',
    },
  ],
  paths: [
    {
      name: 'crypto',
      message: "INVARIANT #2: use @moneta/crypto, do not call Node's crypto directly.",
    },
    {
      name: 'node:crypto',
      message: "INVARIANT #2: use @moneta/crypto, do not call Node's crypto directly.",
    },
  ],
};

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.turbo/**',
      '**/.next/**',
      '**/.expo/**',
      '**/coverage/**',
      '.claude/worktrees/**',
    ],
  },

  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,

  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // Code conventions: no any, no @ts-ignore (ts-expect-error must carry a reason).
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': [
        'error',
        {
          'ts-ignore': true,
          'ts-nocheck': true,
          'ts-check': false,
          'ts-expect-error': 'allow-with-description',
          minimumDescriptionLength: 10,
        },
      ],

      /*
       * `args: 'none'` — this repo is deliberately full of Phase 1–4 skeletons that
       * `throw new Error('not implemented')`. The parameter names in those stubs ARE the
       * contract (see docs/crypto-spec.md), so they must not be renamed to `_sk`, `_kek`
       * just to satisfy the linter. Variables and catch clauses are still checked.
       */
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          args: 'none',
          caughtErrors: 'all',
          ignoreRestSiblings: true,
          varsIgnorePattern: '^_',
        },
      ],

      /*
       * `require-await` off: async belongs to the contract, not to the body.
       * `deriveKeys()` must be async because Argon2id runs through native/WASM, and the
       * sync engine functions must be async because they read SQLite — even while their
       * bodies only throw. Dropping `async` now and adding it back in Phase 1/4 would
       * change the public API twice.
       */
      '@typescript-eslint/require-await': 'off',

      // INVARIANT #2
      'no-restricted-imports': ['error', CRYPTO_ONLY_IMPORTS],

      // INVARIANT #3 — never log keys, ciphertext or plaintext.
      // console.* goes straight out without scrubbing, so block it at the source:
      // all logging must go through safeLog() from @moneta/observability.
      'no-console': 'error',

      // Money is an integer (INVARIANT #6) — parseFloat on financial data is the
      // shortest path to rounding errors.
      'no-restricted-globals': [
        'error',
        {
          name: 'parseFloat',
          message: 'INVARIANT #6: money is an integer. Use parseInt or BigInt.',
        },
      ],
    },
  },

  // packages/crypto is the ONLY place allowed to call primitives.
  {
    files: ['packages/crypto/**/*.ts'],
    rules: {
      'no-restricted-imports': 'off',
      // Key material must come from a CSPRNG, never from Math.random.
      'no-restricted-properties': [
        'error',
        {
          object: 'Math',
          property: 'random',
          message: 'Key material must come from a CSPRNG (randomBytes), not Math.random.',
        },
      ],
    },
  },

  // observability is the logging wrapper — it is allowed to touch the real sink.
  {
    files: ['packages/observability/**/*.ts'],
    rules: { 'no-console': 'off' },
  },

  {
    files: ['apps/api/**/*.ts'],
    rules: {
      '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
    },
  },

  // Tests are allowed to be loud and to build raw fixtures.
  {
    files: ['**/test/**/*.ts', '**/*.test.ts'],
    rules: {
      'no-console': 'off',
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
    },
  },

  // Config files live outside the packages' tsconfig, so they cannot be type-checked.
  {
    files: ['**/*.config.{js,ts,mjs}', 'eslint.config.js', 'vitest.workspace.ts'],
    extends: [tseslint.configs.disableTypeChecked],
  },

  // Last: turn off the rules that conflict with Prettier.
  prettier,
);
