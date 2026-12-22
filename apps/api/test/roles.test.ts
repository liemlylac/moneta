import { ModulesContainer } from '@nestjs/core';
import { expect, it, onTestFinished } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/index.js';
import { buildRoleModules, getSelectedRoles } from '../src/roles/build-role-modules.js';
import { DISCOVERY_PATH, HEALTH_PATH, ROOT_PATH } from '../src/roles/unversioned.js';
import { fixture, prepare } from './config/fixtures/files.js';

const allRoles = ['generic', 'sync', 'messages', 'realtime', 'media', 'keys', 'background'];

it('loads every local role in all mode and deduplicates overlapping selection', async ({
  onTestFinished,
}) => {
  const { paths } = await prepare([fixture('minimal.yaml')], onTestFinished);
  const config = await loadConfig(paths);
  config.instance.roles.push('sync', 'all');
  config.outbound.federation.allow.push('peer.example.com');

  const modules = buildRoleModules(config);
  expect(getSelectedRoles(modules)).toEqual(allRoles);
  expect(getSelectedRoles([])).toEqual([]);
  expect(modules).toHaveLength(allRoles.length);

  const app = await createApp({ modules });
  onTestFinished(() => app.close());
  const loaded = [...app.get(ModulesContainer).values()]
    .map((entry) => entry.metatype.name)
    .filter((name) => name !== 'InternalCoreModule' && name !== 'AppModule');
  expect(loaded).toEqual(
    allRoles.map((role) => role.charAt(0).toUpperCase() + role.slice(1) + 'Module'),
  );
  expect((await app.inject({ url: HEALTH_PATH })).json()).toEqual({ status: 'ok' });
});

it('only loads sync in split mode and uses the protocol 404 for absent routes', async ({
  onTestFinished,
}) => {
  const { paths } = await prepare(
    [fixture('minimal.yaml'), fixture('instance.yaml')],
    onTestFinished,
  );
  const modules = buildRoleModules(await loadConfig(paths));
  expect(getSelectedRoles(modules)).toEqual(['sync']);
  const app = await createApp({ modules });
  onTestFinished(() => app.close());
  expect(
    [...app.get(ModulesContainer).values()].map((entry) => entry.metatype.name).slice(2),
  ).toEqual(['SyncModule']);

  for (const url of [HEALTH_PATH, DISCOVERY_PATH, ROOT_PATH, '/_moneta/client/v1/auth/login']) {
    const response = await app.inject({ url });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({
      error: { code: 'not_found', message: 'Resource not found', retryable: false },
    });
  }
});

it.each(['federation_reader', 'federation_sender'] as const)(
  'requires an allow-list for explicit %s selection',
  async (role) => {
    const { paths } = await prepare([fixture('minimal.yaml')], onTestFinished);
    const config = await loadConfig(paths);
    config.instance.roles = [role];
    expect(() => buildRoleModules(config)).toThrow(
      `${role} requires a non-empty outbound.federation.allow`,
    );

    config.outbound.federation.allow.push('peer.example.com');
    const modules = buildRoleModules(config);
    expect(getSelectedRoles(modules)).toEqual([role]);
    const app = await createApp({ modules });
    onTestFinished(() => app.close());
    expect((await app.inject({ url: HEALTH_PATH })).statusCode).toBe(404);
  },
);
