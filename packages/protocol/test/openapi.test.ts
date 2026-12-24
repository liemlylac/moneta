import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Validator } from '@seriousme/openapi-schema-validator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { buildClientApi, buildPushGateway, toSchema, type Json } from '../scripts/openapi.js';
import { check, main, renderSpecs, SPEC_DIR } from '../scripts/spec.js';
import { API_PREFIX, DISCOVERY_PATH, ENDPOINTS } from '../src/index.js';

type Operation = Json & { operationId: string };
const operations = (document: Json) =>
  Object.entries(document.paths as Record<string, Record<string, Operation>>).flatMap(
    ([path, item]) => Object.entries(item).map(([method, op]) => ({ path, method, op })),
  );
const client = buildClientApi();
const byId = (id: string) => operations(client).find(({ op }) => op.operationId === id)!.op;
const response = (id: string) => JSON.stringify((byId(id).responses as Json)['200']);

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'moneta-spec-'));
});
afterAll(() => rm(dir, { recursive: true }));

describe('documents', () => {
  it('are valid OpenAPI 3.1', async () => {
    for (const document of [client, buildPushGateway()])
      expect(await new Validator().validate(structuredClone(document))).toEqual({ valid: true });
  });

  it('list every endpoint id once', () => {
    const ids = operations(client).map(({ op }) => op.operationId);
    expect(ids.sort()).toEqual(
      [...ENDPOINTS.map((e) => e.id), 'discovery', 'realtime.upgrade'].sort(),
    );
  });

  it('keep every path under the prefix, except discovery', () => {
    const outside = operations(client).filter(({ path }) => !path.startsWith(`${API_PREFIX}/`));
    expect(outside.map(({ path }) => path)).toEqual([DISCOVERY_PATH]);
    expect(operations(buildPushGateway()).map(({ path }) => path)).toEqual([
      '/_moneta/push/v1/notify',
    ]);
  });

  it('match the methods and paths of the documents', async () => {
    const read = (name: string) => readFile(join(SPEC_DIR, '../docs', name), 'utf8');
    const api = await read('client-api.md');
    const rows = api.matchAll(/^\| (?:`([\w.]+)`|— \(WebSocket\)) +\| `([A-Z]+) (\/[^ `]*)/gm);
    const documented = [...rows].map(
      ([, id = 'realtime.upgrade', method = '', path = '']) =>
        `${id} ${method.toLowerCase()} ${API_PREFIX}${path}`,
    );
    // client-api.md leaves the sync routes to sync-protocol.md.
    const sync = (await read('sync-protocol.md')).matchAll(
      /^(GET|POST) +(\/_moneta\/client\/v1\/(sync|messages)\/[^ ?\n]+)/gm,
    );
    for (const [, verb = '', path = '', role = ''] of sync)
      documented.push(`${role}.${verb === 'GET' ? 'pull' : 'push'} ${verb.toLowerCase()} ${path}`);
    const generated = operations(client)
      .filter(({ op }) => op.operationId !== 'discovery')
      .map(({ path, method, op }) => `${op.operationId} ${method} ${path}`);
    expect(generated.sort()).toEqual([...new Set(documented)].sort());
  });

  it('show full responses and every enum value', () => {
    const directory = ['umkPub', 'uekBinding', 'devices', 'revocations', 'rotations'];
    const expected: Record<string, string[]> = {
      'users.previewInvite': directory,
      'users.getPresenceSettings': ['hideLastSeen', 'contacts_and_members', 'contacts', 'nobody'],
      'media.presignDownload': ['url', '^https:', 'expiresAt'],
      discovery: ['none', 'hcaptcha', 'turnstile', 'recaptcha'],
    };
    for (const [id, words] of Object.entries(expected))
      for (const word of words) expect(response(id)).toContain(`"${word}"`);
    expect(JSON.stringify(byId('pushers.register'))).toContain('["apns","fcm","unifiedpush"]');
  });

  it('describe bytes, redirects, forms, refinements and entries', () => {
    const octets = '"application/octet-stream"';
    expect(JSON.stringify(byId('media.localPut').requestBody)).toContain(octets);
    expect(response('media.localGet')).toContain(octets);
    expect(byId('sso.start').responses).toHaveProperty('302');
    expect(JSON.stringify(byId('sso.callbackForm'))).toContain('x-www-form-urlencoded');
    expect(JSON.stringify(byId('devices.register'))).toContain('DeviceLimitError');
    expect(response('auth.loginFinish')).not.toContain('additionalProperties":false');
    expect(JSON.stringify(byId('auth.loginStart'))).toContain('canonical base64url of 96 bytes');
    expect(response('sync.pull')).toContain('ciphertextHash');
    expect(response('keys.inboxList')).toContain('fromDeviceId');
    expect(byId('messages.pull')['x-moneta-query-variants']).toHaveLength(2);
    expect(byId('messages.pull').description).toContain('exactly one');
    expect(JSON.stringify(byId('sync.push'))).toContain('by their error: records of more than one');
    expect(byId('sync.pull').parameters).toContainEqual({
      ...{ name: 'limit', in: 'query', required: true },
      schema: { type: 'integer', minimum: 1, maximum: 500 },
    });
  });
});

describe('failures', () => {
  it.each([
    ['unknown', z.unknown()],
    ['any', z.object({ a: z.any() })],
    ['custom', z.custom()],
    ['undefined', z.undefined()],
    ['date', z.date()],
    ['transform', z.string().transform(Number)],
    ['pipe', z.string().pipe(z.string().min(1))],
    ['regex flags', z.string().regex(/a/i)],
    ['unanchored protocol', z.url({ protocol: /https/ })],
  ])('refuses %s', (_, schema) => {
    expect(() => toSchema(schema)).toThrow();
  });

  it('marks a refinement without a message', () => {
    expect(toSchema(z.string().refine(Boolean)).description).toContain('normative documents');
  });

  it('refuses params that differ from the path, and a duplicated route', () => {
    const [pull] = ENDPOINTS;
    expect(() => buildClientApi([{ ...pull!, path: '/sync' }])).toThrow('differ');
    expect(() => buildClientApi([pull!, pull!])).toThrow('two operations');
  });
});

describe('spec files', () => {
  it('are deterministic, committed, and reported when missing or edited', async () => {
    const rendered = await renderSpecs();
    expect(await renderSpecs()).toEqual(rendered);
    expect(await check()).toEqual([]);
    const names = Object.keys(rendered);
    expect(await check(dir)).toEqual(names);
    expect(await main('generate', dir)).toBe(0);
    expect(await main('check', dir)).toBe(0);
    await writeFile(join(dir, names[0]!), '{}\n');
    expect(await check(dir)).toEqual([names[0]]);
    expect(await main('check', dir)).toBe(1);
    expect(await main('nonsense', dir)).toBe(2);
  });
});
