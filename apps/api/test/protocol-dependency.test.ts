import { API_PREFIX } from '@moneta/protocol';
import { expect, it } from 'vitest';

it('uses the protocol package for the API prefix', () => {
  expect(API_PREFIX).toBe('/_moneta/client/v1');
});
