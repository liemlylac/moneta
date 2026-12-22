import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { API_PREFIX, API_VERSION, defineEndpoint, ENDPOINTS, ROLE_PREFIXES } from '../src/index.js';
import type { Role } from '../src/index.js';

const define = (role: Role, path: string) =>
  defineEndpoint({ id: 'x', method: 'GET', auth: 'none', response: z.unknown(), role, path });

describe('defineEndpoint', () => {
  it.each<[Role, string]>([
    ['sync', '/sync/{spaceId}'],
    ['generic', '/spaces'],
    ['generic', '/realtime/ticket'],
    ['generic', '/unclaimed'],
    ['realtime', '/realtime'],
    ['keys', '/keys/backup'],
  ])('accepts %s %s', (role, path) => {
    expect(define(role, path).path).toBe(path);
  });

  it.each<[Role, string]>([
    ['sync', '/messages/{spaceId}'],
    ['sync', '/synced'],
    ['sync', '/unclaimed'],
    ['generic', '/sync/x'],
    ['generic', '/keys'],
    ['realtime', '/realtime/ticket'],
    ['generic', 'auth'],
    ['generic', `${API_PREFIX}/sync/x`],
  ])('refuses %s %s', (role, path) => {
    expect(() => define(role, path)).toThrow('not under the prefixes');
  });
});

it('has a v1 registry with unique ids, each path under its role', () => {
  expect([API_VERSION, API_PREFIX]).toEqual(['v1', '/_moneta/client/v1']);
  expect(Object.keys(ROLE_PREFIXES)).toHaveLength(6);
  const ids = ENDPOINTS.map((e) => e.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids).toEqual(expect.arrayContaining(['sync.pull', 'sync.push']));
  expect(ids).toEqual(expect.arrayContaining(['messages.pull', 'messages.push']));
  for (const endpoint of ENDPOINTS) expect(defineEndpoint(endpoint)).toBe(endpoint);
});
