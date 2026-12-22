import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createShell, devScreens, screenNames } from '../src/routes.js';
import config from '../vite.config.js';

const root = fileURLToPath(new URL('..', import.meta.url));

describe('createShell', () => {
  it('lists the developer screens and selects each one', () => {
    const show = vi.fn();
    const shell = createShell(devScreens, show);

    expect(shell.routes).toEqual(['server', 'account', 'wallet', 'trust', 'sync']);
    expect(shell.current).toBeNull();
    for (const name of screenNames) {
      expect(shell.navigate(name)).toBe(true);
      expect(shell.current).toBe(name);
      expect(show).toHaveBeenLastCalledWith(devScreens[name]?.());
    }
  });

  it('clears the view on a missing route, including prototype names', () => {
    const show = vi.fn();
    const shell = createShell({ wallet: () => 'w' }, show);

    for (const name of ['server', 'nope', '__proto__', 'toString']) {
      shell.navigate('wallet');
      expect(shell.navigate(name)).toBe(false);
      expect(shell.current).toBeNull();
      expect(show).toHaveBeenLastCalledWith(null);
    }
  });

  it('is empty when the developer screens are off', () => {
    const show = vi.fn();
    const shell = createShell({}, show);

    expect(shell.routes).toEqual([]);
    expect(shell.navigate('wallet')).toBe(false);
    expect(show).toHaveBeenLastCalledWith(null);
  });

  it('propagates a failing factory and keeps the previous route', () => {
    const show = vi.fn();
    const shell = createShell(
      {
        server: () => 's',
        wallet: () => {
          throw new Error('broken screen');
        },
      },
      show,
    );
    shell.navigate('server');

    expect(() => shell.navigate('wallet')).toThrow('broken screen');
    expect(shell.current).toBe('server');
    expect(show).toHaveBeenCalledTimes(1);
  });
});

describe('main entry', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  class Node {
    textContent = '';
    type = '';
    children: Node[] = [];
    click: () => void = () => undefined;
    addEventListener(_type: string, listener: () => void): void {
      this.click = listener;
    }
    append(...nodes: Node[]): void {
      this.children.push(...nodes);
    }
    replaceChildren(...nodes: Node[]): void {
      this.children = nodes;
    }
  }

  it('mounts navigation that drives the view', async () => {
    const app = new Node();
    vi.stubGlobal('document', {
      getElementById: (id: string) => (id === 'app' ? app : null),
      createElement: () => new Node(),
    });
    await import('../src/main.js');

    const [nav, view] = app.children;
    expect(nav?.children.map((button) => button.textContent)).toEqual([...screenNames]);
    nav?.children[2]?.click();
    expect(view?.textContent).toBe('moneta-dev-screen:wallet');
  });

  it('fails without the mount element', async () => {
    vi.stubGlobal('document', { getElementById: () => null });
    await expect(import('../src/main.js')).rejects.toThrow('missing #app element');
  });
});

describe('vite shell', () => {
  it('serves from a loopback origin with no proxy', async () => {
    expect(config.server).toEqual({ host: '127.0.0.1', port: 5173, strictPort: true });
    const server = await createServer({ root, logLevel: 'silent', server: { port: 0 } });
    try {
      await server.listen();
      const url = server.resolvedUrls?.local[0];
      expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
      const response = await fetch(url ?? '');
      expect(await response.text()).toContain('src="/src/main.ts"');
    } finally {
      await server.close();
    }
  });

  it('builds a static page without the developer screens', () => {
    const outDir = mkdtempSync(join(tmpdir(), 'moneta-web-'));
    try {
      // A child process: vitest's NODE_ENV=test would make an in-process build a dev build.
      execFileSync(
        process.execPath,
        [join(root, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', outDir, '--emptyOutDir'],
        { cwd: root, env: { ...process.env, NODE_ENV: 'production' }, stdio: 'pipe' },
      );
      expect(readFileSync(join(outDir, 'index.html'), 'utf8')).toContain('<div id="app">');
      const scripts = readdirSync(join(outDir, 'assets')).filter((file) => file.endsWith('.js'));
      expect(scripts.length).toBeGreaterThan(0);
      const bundle = scripts
        .map((file) => readFileSync(join(outDir, 'assets', file), 'utf8'))
        .join();
      expect(bundle).toContain('missing #app element');
      expect(bundle).not.toContain('moneta-dev-screen');
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  }, 60_000);
});
