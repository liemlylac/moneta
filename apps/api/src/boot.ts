import { once } from 'node:events';
import { chmod } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { parseArgs, promisify } from 'node:util';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { z } from 'zod';
import { createApp } from './app.js';
import { ConfigError, ConfigModule, loadConfig, type MonetaConfig } from './config/index.js';
import { createMetricsRegistry } from './metrics/counters.js';
import { MetricsModule } from './metrics/metrics.module.js';
import { registerRequestCounter } from './metrics/request-counter.js';
import { OUTBOUND_CLIENT, OutboundClient, OutboundModule } from './outbound/index.js';
import { RequestContextModule } from './request-context/request-context.module.js';
import { buildRoleModules } from './roles/build-role-modules.js';
import { ServerKeyModule } from './server-key/server-key.module.js';
import { loadServerKey } from './server-key/server-key.js';
import { serverNameLockCheck } from './server-name-lock/server-name-lock.js';
import { createStorage, StorageModule, type Storage } from './storage/index.js';
import { initErrorReporting } from './telemetry/error-reporting.js';
import { logEvent } from './telemetry/log-event.js';
import { installLogSink, MonetaLogger } from './telemetry/moneta-logger.js';

export interface BootContext {
  config: MonetaConfig;
  storage: Storage;
}

export const startupChecks: ((ctx: BootContext) => Promise<void>)[] = [serverNameLockCheck];

export interface RunningServer {
  app: NestFastifyApplication;
  port: number | undefined; // `undefined` on a Unix socket
  close(): Promise<void>;
}

// Fixed or value-free reasons only: the loader's messages hold the key path.
async function configStep<T>(key: string, step: () => T | Promise<T>, reason?: string) {
  try {
    return await step();
  } catch (error) {
    throw new ConfigError([{ key, reason: reason ?? (error as Error).message }]);
  }
}

async function listen(app: NestFastifyApplication, config: MonetaConfig): Promise<RunningServer> {
  const { port, bind, path, mode } = config.instance.listen;
  const extra: Server[] = [];
  const close = async () => {
    await Promise.all(extra.map((server) => promisify(server.close.bind(server))()));
    await app.close();
  };
  const fastify = app.getHttpAdapter().getInstance();
  try {
    if (path !== null) {
      await fastify.listen({ path });
      await chmod(path, Number.parseInt(mode, 8));
      return { app, port: undefined, close };
    }
    // Without `ipv6Only`, `::` also takes the IPv4 port that another entry asks for.
    const ipv6Only = bind.length > 1;
    const [first = '', ...others] = bind;
    await fastify.listen({ port, host: first, ipv6Only });
    const primary = fastify.server;
    for (const host of others) {
      const server = createServer((req, res) => void primary.emit('request', req, res));
      await once(server.listen({ port, host, ipv6Only }), 'listening');
      extra.push(server);
    }
    return { app, port: (primary.address() as AddressInfo).port, close };
  } catch (error) {
    await close();
    throw error;
  }
}

export async function boot(argv: string[]): Promise<RunningServer> {
  const usage = 'usage: moneta --config <path> [--config <path> ...]';
  const option = { type: 'string', multiple: true } as const;
  const paths = () =>
    z.array(z.string()).parse(parseArgs({ args: argv, options: { config: option } }).values.config);
  const config = await loadConfig(await configStep('--config', paths, usage));
  installLogSink(config.observability.logging, config.instance.logging);
  const store = await configStep(
    'server.signing_key_path, server.old_signing_keys',
    () => loadServerKey(config),
    'cannot load the server keys',
  );
  const roles = await configStep('instance.roles', () => buildRoleModules(config));
  const { instance } = config;
  const handle = await createStorage(config.storage, {
    roles: instance.roles,
    mayMigrate: instance.roles.some((role) => role === 'all' || role === 'generic'),
  });
  const { storage } = handle;
  try {
    for (const check of startupChecks) await check({ config, storage });
    const registry = createMetricsRegistry();
    const app = await createApp({
      logger: new MonetaLogger(config.observability.logging, config.instance.logging),
      modules: [
        ConfigModule.forRoot(config),
        ServerKeyModule.forRoot(store),
        StorageModule.forRoot(storage),
        RequestContextModule,
        MetricsModule.forRoot(registry),
        OutboundModule,
        ...roles,
      ],
    });
    initErrorReporting(config, app.get<OutboundClient>(OUTBOUND_CLIENT), registry);
    registerRequestCounter(app, registry);
    const server = await listen(app, config);
    return { ...server, close: () => server.close().finally(() => handle.close()) };
  } catch (error) {
    await handle.close().catch((closeError: unknown) => {
      logEvent('error', 'storage.unavailable', { error: closeError });
    });
    throw error;
  }
}
