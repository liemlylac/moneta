import { readFileSync } from 'node:fs';
import { Socket as UdpSocket } from 'node:dgram';
import { Server, Socket } from 'node:net';
import ts from 'typescript';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import type * as api from '../src/index.js';

const SOURCES = {
  '../src/conflict.js': ['resolveConflict'],
  '../src/engine.js': ['pullLoop', 'pushPending', 'rebuildDerived'],
  '../src/presentation/device-label.js': ['deviceLabel'],
  '../src/presentation/invite-text.js': ['historyText', 'removalText'],
  '../src/presentation/item-label.js': ['itemLabel'],
  '../src/presentation/minor-units.js': ['formatMinorUnits'],
  '../src/presentation/progress-text.js': ['progressText'],
  '../src/presentation/progress.js': ['advanceProgress'],
  '../src/presentation/screen-model.js': [
    'ACTIONS',
    'createFixturePresenter',
    'ScreenModel',
    'SCREENS',
  ],
};

/** Follows what survives compilation, so type-only imports do not count. */
function moduleGraph(entry: URL) {
  const files = new Set<string>();
  const packages = new Set<string>();
  const visit = (url: URL) => {
    const file = url.pathname.split('/src/')[1]!;
    if (files.has(file)) return;
    files.add(file);
    const compiled = ts.transpileModule(readFileSync(url, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    for (const { fileName } of ts.preProcessFile(compiled, true, true).importedFiles) {
      if (fileName.startsWith('.')) visit(new URL(fileName.replace(/\.js$/, '.ts'), url));
      else packages.add(fileName);
    }
  };
  visit(entry);
  return { files: [...files].sort(), packages: [...packages].sort() };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('sync-core entry', () => {
  it('opens no socket while it is imported', async () => {
    const network = [
      vi.spyOn(Socket.prototype, 'connect'),
      vi.spyOn(Server.prototype, 'listen'),
      vi.spyOn(UdpSocket.prototype, 'bind'),
      vi.spyOn(UdpSocket.prototype, 'send'),
    ];
    const fetch = vi.fn();
    const webSocket = vi.fn();
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('WebSocket', webSocket);
    vi.resetModules();
    await import('../src/index.js');
    for (const spy of [...network, fetch, webSocket]) expect(spy).not.toHaveBeenCalled();
  });

  it('reaches only the published modules, with no driver, session or UI toolkit', () => {
    const { files, packages } = moduleGraph(new URL('../src/index.ts', import.meta.url));
    const published = Object.keys(SOURCES).map((path) => path.slice(7).replace(/js$/, 'ts'));
    expect(files).toEqual(['index.ts', ...published].sort());
    expect(packages).toEqual(['@moneta/schema', 'zod']);
  });

  it('names every export', () => {
    const source = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
    expect(source).not.toContain('*');
  });

  it('publishes exactly the listed values, each the one its module defines', async () => {
    const root: Record<string, unknown> = await import('../src/index.js');
    expect(Object.keys(root).sort()).toEqual(Object.values(SOURCES).flat().sort());
    for (const [path, names] of Object.entries(SOURCES)) {
      const source = (await import(path)) as Record<string, unknown>;
      for (const name of names) expect(root[name], name).toBe(source[name]);
    }
  });

  it('publishes the contracts of those values', () => {
    expectTypeOf<Parameters<typeof api.deviceLabel>[2]>().toEqualTypeOf<'web' | undefined>();
    expectTypeOf<ReturnType<typeof api.deviceLabel>>().toEqualTypeOf<api.DeviceLabel>();
    expectTypeOf<Parameters<typeof api.historyText>[0]>().toEqualTypeOf<api.HistoryChoice>();
    expectTypeOf<Parameters<typeof api.itemLabel>[0]>().toEqualTypeOf<api.ItemState>();
    expectTypeOf<ReturnType<typeof api.progressText>>().toEqualTypeOf<api.ProgressText>();
    expectTypeOf<Parameters<typeof api.advanceProgress>>().toEqualTypeOf<
      [api.ProgressState, api.ProgressEvent]
    >();
    expectTypeOf<api.ProgressState>().toEqualTypeOf<ReadonlyMap<string, api.SpaceProgress>>();
    expectTypeOf<Parameters<api.ScreenModel['go']>[0]>().toEqualTypeOf<api.ScreenId>();
    expectTypeOf<Parameters<api.ScreenModel['submit']>>().toEqualTypeOf<[api.ActionName]>();
    expectTypeOf<
      ReturnType<api.ScreenModel['submit']>
    >().resolves.toEqualTypeOf<api.SubmitResult>();
    expectTypeOf<Parameters<api.ActionPort['connect']>[0]>().toEqualTypeOf<
      api.ActionInput<'connect'>
    >();
    expectTypeOf<Parameters<typeof api.pullLoop>[1]>().toEqualTypeOf<api.SyncStorage>();
    expectTypeOf<Parameters<typeof api.pullLoop>[2]>().toEqualTypeOf<api.SyncTransport>();
  });
});
