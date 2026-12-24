import { execFile } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateSpaceKey, generateUserKeys } from '@moneta/crypto';
import { openIdbStore, PickleVault, WebKeyStore } from '@moneta/keystore-web';
import { probeSqlite } from '../../src/wasm.js';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../..', import.meta.url));

const probeEntry = {
  'index.html': '<pre id="out"></pre><script type="module" src="./main.ts"></script>',
  'main.ts': `
    import { PickleVault, WebKeyStore } from '@moneta/keystore-web';
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event) => {
      document.getElementById('out')!.textContent = JSON.stringify({
        probe: event.data,
        exports: [typeof WebKeyStore.open, typeof PickleVault.create],
      });
    };
  `,
  'worker.ts': `
    import { probeSqlite } from '../../src/wasm';
    void probeSqlite().then((result) => self.postMessage(result));
  `,
};

// Stands in for the browser: runs the built chunks under their HTTP URLs.
const browserPeer = `
  import vm from 'node:vm';
  const origin = process.argv[1];
  const evaluate = async (url) => {
    const source = await (await fetch(url)).text();
    const chunk = new vm.SourceTextModule(source, {
      identifier: url,
      initializeImportMeta: (meta) => { meta.url = url; },
    });
    await chunk.link((name) => { throw new Error('unexpected import ' + name); });
    await chunk.evaluate();
  };
  const output = {
    set textContent(text) { process.stdout.write(text); },
  };
  let page;
  globalThis.document = {
    createElement: () => ({ relList: { supports: () => true } }),
    getElementById: () => output,
  };
  globalThis.Worker = class {
    constructor(url) {
      page = this;
      this.url = String(url);
    }
  };
  const html = await (await fetch(origin)).text();
  await evaluate(new URL(/src="([^"]+)"/.exec(html)[1], origin).href);
  const workerUrl = new URL(page.url, origin);
  globalThis.self = { location: workerUrl, postMessage: (data) => page.onmessage({ data }) };
  await evaluate(workerUrl.href);
`;

const contentTypes: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('static WASM probe build', () => {
  it('loads the worker and the WASM asset from its own origin', async () => {
    const entry = mkdtempSync(join(root, 'node_modules/.probe-'));
    const dist = join(entry, 'dist');
    const requests: string[] = [];
    const files = new Set<string>();
    const server = createServer((request, response) => {
      const path = request.url === '/' ? '/index.html' : (request.url ?? '');
      requests.push(path);
      if (!files.has(path)) {
        response.writeHead(404).end();
        return;
      }
      const body = readFileSync(join(dist, path));
      response.writeHead(200, { 'content-type': contentTypes[extname(path)] ?? '' }).end(body);
    });
    try {
      for (const [name, source] of Object.entries(probeEntry)) {
        writeFileSync(join(entry, name), source);
      }
      // A child process: vitest's NODE_ENV=test would make an in-process build a dev build.
      await run(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'build', entry], {
        cwd: entry,
        env: { ...process.env, NODE_ENV: 'production' },
      });
      const assets = readdirSync(join(dist, 'assets'));
      ['/index.html', ...assets.map((file) => `/assets/${file}`)].forEach((path) =>
        files.add(path),
      );
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/`;

      const { stdout } = await run(
        process.execPath,
        ['--experimental-vm-modules', '--input-type=module', '-e', browserPeer, origin],
        { timeout: 30_000 },
      );

      expect(JSON.parse(stdout)).toEqual({
        probe: { version: '3.55.0', echo: 42 },
        exports: ['function', 'function'],
      });
      const wasm = assets.find((file) => file.endsWith('.wasm'));
      const worker = assets.find((file) => file.startsWith('worker-'));
      expect(requests).toContain(`/assets/${String(wasm)}`);
      expect(requests).toContain(`/assets/${String(worker)}`);
    } finally {
      server.close();
      rmSync(entry, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('browser store', () => {
  it('unlocks the pickled keys and queries a memory database that persists nothing', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    const owner = {
      userId: 'u_aaaaaaaaaaaaaaaaaaaaaaaaaa',
      serverName: 'example.org',
      deviceId: '01900000-0000-7000-8000-000000000001',
    };
    const { umk, uek } = generateUserKeys();
    const keys = { umkSecret: umk.secretKey, uekSecret: uek.secretKey, spaceKeys: [] };
    const store = await openIdbStore({ dbName: 'moneta' });
    const keyStore = await WebKeyStore.open({ store });
    const vault = await PickleVault.create({ store, keyStore, randomKey: generateSpaceKey });
    const revision = await vault.save(keys, owner, null);

    const loaded = await vault.load(owner);
    // Compared as booleans, so a failure never prints a secret.
    const same = (held: Uint8Array | undefined, secret: Uint8Array) =>
      held !== undefined && Buffer.from(held).equals(secret);
    expect(same(loaded?.keys.umkSecret, umk.secretKey)).toBe(true);
    expect(same(loaded?.keys.uekSecret, uek.secretKey)).toBe(true);
    expect(loaded?.keys.spaceKeys).toHaveLength(0);
    expect(loaded?.revision).toBe(revision);
    await expect(probeSqlite()).resolves.toEqual({ version: '3.55.0', echo: 42 });
    expect((await indexedDB.databases()).map((database) => database.name)).toEqual(['moneta']);
    store.close();
  });
});
