import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));

const ENTRY = `
import { Controller, Get, Injectable, Module } from '@nestjs/common';
import { REDACTED } from '@moneta/observability';
import { createApp } from '../src/app.js';
@Injectable() class Source { value = REDACTED; }
@Controller('probe') class Probe {
  constructor(private readonly source: Source) {}
  @Get() read() { return { value: this.source.value }; }
}
@Module({ controllers: [Probe], providers: [Source] }) class ProbeModule {}
const app = await createApp({ modules: [ProbeModule] });
process.stdout.write((await app.inject({ url: '/probe' })).body);
await app.close();
`;

it('runs TypeScript with workspace imports and constructor injection under the dev loader', async ({
  onTestFinished,
}) => {
  const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as {
    scripts: { dev: string };
  };
  const [command, ...args] = manifest.scripts.dev.split(' ');
  expect(command).toBe('node');
  expect(args.at(-1)).toBe('src/main.ts');

  const directory = await mkdtemp(join(root, '.dev-script-'));
  onTestFinished(() => rm(directory, { recursive: true }));
  const entry = join(directory, 'entry.ts');
  await writeFile(entry, ENTRY);

  const { stdout } = await promisify(execFile)(process.execPath, [...args.slice(0, -1), entry], {
    cwd: root,
    timeout: 30_000,
  });

  expect(JSON.parse(stdout)).toEqual({ value: '[redacted]' });
}, 40_000);
