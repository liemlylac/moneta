import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';

const eslint = new ESLint({
  cwd: fileURLToPath(new URL('../../../..', import.meta.url)),
  overrideConfig: tseslint.configs.disableTypeChecked,
});

async function restricted(code: string, file = 'anything.ts') {
  const [result] = await eslint.lintText(code, { filePath: `apps/api/src/${file}` });
  expect(result?.fatalErrorCount).toBe(0);
  return result?.messages.some((message) => message.ruleId?.startsWith('no-restricted-'));
}

const clients = ['http', '* as http', '{ request }', '{ get }', '{ Agent }', '{ ClientRequest }'];
const imports = (bindings: string[], modules: string) =>
  modules.split(' ').flatMap((m) => bindings.map((b) => `import ${b} from '${m}';`));

const outboundOnly = [
  ...imports(clients, 'node:http http node:https https'),
  ...imports(['{ connect }', '{ Socket }'], 'node:net net node:tls tls node:http2'),
  ...imports(['client'], 'undici axios got node-fetch undici/types'),
  "await fetch('https://example.com');",
  ...['globalThis', 'global'].map((root) => `await ${root}.fetch('https://example.com');`),
  'new XMLHttpRequest();',
  "export { request } from 'node:http';",
  "await import('node:https');",
  "await import('got');",
  "import http = require('node:http');",
];

const allowedEverywhere = [
  "import { createServer, type Server } from 'node:http';",
  "import { createServer } from 'https';",
  "import type { Agent } from 'node:http';",
  "import { isIP, isIPv4, type LookupFunction } from 'node:net';",
  "await import('node:fs');",
];

describe('INVARIANT #26 lint rule', { timeout: 30_000 }, () => {
  it.each(outboundOnly)('allows only src/outbound to use: %s', async (code) => {
    expect(await restricted(code)).toBe(true);
    expect(await restricted(code, 'outbound/x.ts')).toBe(false);
  });

  it.each(allowedEverywhere)('allows: %s', async (code) => {
    expect(await restricted(code)).toBe(false);
  });

  it.each(['anything.ts', 'outbound/x.ts'])('keeps INVARIANTS #2 and #6 in %s', async (file) => {
    expect(await restricted("import { sha256 } from '@noble/hashes/sha2';", file)).toBe(true);
    expect(await restricted("import { randomBytes } from 'node:crypto';", file)).toBe(true);
    expect(await restricted("parseFloat('1');", file)).toBe(true);
  });
});
