import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';
import { buildClientApi, buildPushGateway } from './openapi.js';

export const SPEC_DIR = fileURLToPath(new URL('../../../spec/', import.meta.url));

const sortKeys = (_key: string, value: unknown) =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
    : value;

export async function renderSpecs(): Promise<Record<string, string>> {
  const documents = {
    'client-api.v1.openapi.json': buildClientApi(),
    'push-gateway.v1.openapi.json': buildPushGateway(),
  };
  const config = await resolveConfig(join(SPEC_DIR, 'x.json'));
  const files = Object.entries(documents).map(async ([name, document]) => {
    const text = JSON.stringify(document, sortKeys, 2);
    return [name, await format(text, { ...config, parser: 'json' })] as const;
  });
  return Object.fromEntries(await Promise.all(files));
}

/** Returns the names of the files that are missing or differ. */
export async function check(dir = SPEC_DIR): Promise<string[]> {
  const stale: string[] = [];
  for (const [name, text] of Object.entries(await renderSpecs())) {
    const path = join(dir, name);
    const current = existsSync(path) ? await readFile(path, 'utf8') : undefined;
    if (current !== text) stale.push(name);
  }
  return stale;
}

export async function main(command: string | undefined, dir = SPEC_DIR): Promise<number> {
  if (command === 'generate') {
    for (const [name, text] of Object.entries(await renderSpecs()))
      await writeFile(join(dir, name), text);
    return 0;
  }
  if (command !== 'check') {
    process.stderr.write('usage: spec.ts generate|check\n');
    return 2;
  }
  const stale = await check(dir);
  if (stale.length === 0) return 0;
  process.stderr.write(`out of date: ${stale.join(', ')}; run spec:generate\n`);
  return 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  process.exitCode = await main(process.argv[2]);
