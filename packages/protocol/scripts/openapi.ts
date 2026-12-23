import { Envelope, RecordStub } from '@moneta/schema';
import { z } from 'zod';
import * as protocol from '../src/index.js';

const { API_PREFIX, DISCOVERY_PATH, ENDPOINTS, ERRORS, PUSH_NOTIFY } = protocol;

export type Json = Record<string, unknown>;
type Endpoint = (typeof ENDPOINTS)[number];

const pullPage = protocol.PullPage.extend({
  records: z.array(z.union([Envelope, RecordStub])),
});
// The DTOs leave these entries unknown because a reader parses them one by one.
const ENTRY_RESPONSES: Record<string, z.ZodType> = {
  'sync.pull': pullPage,
  'messages.pull': pullPage,
  'keys.inboxList': protocol.InboxPage.extend({
    messages: z.array(protocol.InboxItem).max(protocol.MAX_INBOX_PAGE),
  }),
};

export function toSchema(schema: z.ZodType, mode: 'body' | 'query' = 'body'): Json {
  const { $schema, ...json } = z.toJSONSchema(schema, {
    // A query arrives as text; the output side of a pipe holds the real type and bounds.
    io: mode === 'query' ? 'output' : 'input',
    override: ({ zodSchema, jsonSchema }) => {
      const def = zodSchema._zod.def as z.core.$ZodTypeDef & { protocol?: RegExp };
      if (['any', 'unknown'].includes(def.type) || (mode === 'body' && def.type === 'pipe'))
        throw new Error(`cannot represent a ${def.type} schema`);
      const rules: string[] = [];
      for (const check of def.checks ?? []) {
        const { check: kind, error, pattern } = check._zod.def as z.core.$ZodCheckDef & Json;
        if (pattern instanceof RegExp && pattern.flags !== '')
          throw new Error(`cannot represent the flags of ${String(pattern)}`);
        if (kind !== 'custom') continue;
        const message = typeof error === 'function' ? (error as () => unknown)() : undefined;
        rules.push(typeof message === 'string' ? message : 'see the normative documents');
      }
      if (rules.length > 0)
        jsonSchema.description = `Further checks, by their error: ${rules.join('; ')}`;
      if (def.protocol) jsonSchema.pattern = schemePattern(def.protocol);
    },
  });
  return json;
}

function schemePattern({ source, flags }: RegExp): string {
  if (flags !== '' || !source.startsWith('^') || !source.endsWith('$'))
    throw new Error(`cannot represent the URL protocol ${source}`);
  return `${source.slice(0, -1)}:`;
}

const isBytes = (schema: z.ZodType) =>
  schema.def.type === 'custom' &&
  schema.safeParse(new Uint8Array()).success &&
  !schema.safeParse({}).success;

function content(schema: z.ZodType, type = 'application/json'): Json {
  return isBytes(schema)
    ? { 'application/octet-stream': { schema: { contentMediaType: 'application/octet-stream' } } }
    : { [type]: { schema: toSchema(schema) } };
}

function parameters(endpoint: Endpoint): Json {
  const names = [...endpoint.path.matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
  const params = (endpoint.params ? toSchema(endpoint.params).properties : {}) as Json;
  if (names.sort().join() !== Object.keys(params).sort().join())
    throw new Error(`endpoint ${endpoint.id}: path and params differ`);
  const list: Json[] = names.map((name = '') => ({
    ...{ name, in: 'path', required: true, schema: params[name] },
  }));
  if (!endpoint.query) return { parameters: list };
  const json = toSchema(endpoint.query, 'query');
  const variants = (json.anyOf ?? [json]) as { properties: Json; required?: string[] }[];
  const properties = Object.assign({}, ...variants.map((v) => v.properties)) as Json;
  for (const [name, schema] of Object.entries(properties)) {
    const required = variants.every((v) => v.required?.includes(name));
    list.push({ name, in: 'query', required, schema });
  }
  const oneOf = variants.map((v) => Object.keys(v.properties).sort());
  const choice = json.anyOf && 'Send exactly one parameter set of x-moneta-query-variants.';
  const description = [json.description, choice].filter(Boolean).join(' ');
  return {
    parameters: list,
    ...(description ? { description } : {}),
    ...(json.anyOf ? { 'x-moneta-query-variants': oneOf } : {}),
  };
}

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: Json) => ({ 'application/json': { schema } });
const errorResponse = { description: 'Error', content: json(ref('ErrorBody')) };
const ok = (schema: z.ZodType): Json => ({
  '200': { description: 'OK', content: content(schema) },
  default: errorResponse,
});

function operation(endpoint: Endpoint): Json {
  const { id, body, response, role, auth } = endpoint;
  const redirect = response.def.type === 'undefined';
  const location = { Location: { schema: { type: 'string' } } };
  const responses: Json = redirect
    ? { '302': { description: 'Redirect', headers: location }, default: errorResponse }
    : ok(ENTRY_RESPONSES[id] ?? response);
  if (id === 'devices.register') {
    const either = { anyOf: [ref('DeviceLimitError'), ref('ErrorBody')] };
    responses['409'] = { description: 'Conflict or device cap', content: json(either) };
  }
  const type = id === 'sso.callbackForm' ? 'application/x-www-form-urlencoded' : undefined;
  return {
    operationId: id,
    'x-moneta-role': role,
    security: auth === 'dpop' ? [{ dpop: [] }] : [],
    ...parameters(endpoint),
    ...(body ? { requestBody: { required: true, content: content(body, type) } } : {}),
    responses,
  };
}

const document = (title: string, paths: Json, extra: Json): Json => ({
  ...{ openapi: '3.1.0', info: { title, version: '1.0.0-draft' }, paths, ...extra },
});

export function buildClientApi(endpoints: readonly Endpoint[] = ENDPOINTS): Json {
  const paths: Record<string, Json> = {};
  const add = (path: string, method: string, value: Json) => {
    const item = (paths[path] ??= {});
    const key = method.toLowerCase();
    if (key in item) throw new Error(`two operations on ${method} ${path}`);
    item[key] = value;
  };
  for (const e of endpoints) add(`${API_PREFIX}${e.path}`, e.method, operation(e));
  add(DISCOVERY_PATH, 'GET', {
    operationId: 'discovery',
    security: [],
    responses: ok(protocol.DiscoveryDocument),
  });
  add(`${API_PREFIX}/realtime`, 'GET', {
    operationId: 'realtime.upgrade',
    'x-moneta-role': 'realtime',
    security: [],
    parameters: [
      { name: 'ticket', in: 'query', required: true, schema: { type: 'string', minLength: 1 } },
    ],
    'x-moneta-client-message': ref('ClientMessage'),
    'x-moneta-server-message': ref('ServerMessage'),
    responses: { '101': { description: 'WebSocket' }, default: errorResponse },
  });
  const named = ['ErrorBody', 'DeviceLimitError', 'ClientMessage', 'ServerMessage'] as const;
  const description =
    'RFC 9449 proof. Session calls also send "Authorization: DPoP <accessToken>"; ' +
    'docs/client-api.md says which routes need a session.';
  return document('Moneta client-server API', paths, {
    'x-moneta-errors': ERRORS,
    components: {
      schemas: Object.fromEntries(named.map((name) => [name, toSchema(protocol[name])])),
      securitySchemes: { dpop: { type: 'apiKey', in: 'header', name: 'DPoP', description } },
    },
  });
}

export function buildPushGateway(): Json {
  const { id, method, path, body, response } = PUSH_NOTIFY;
  const notify = {
    operationId: id,
    security: [],
    requestBody: { required: true, content: content(body) },
    responses: ok(response),
  };
  return document(
    'Moneta push gateway API',
    { [path]: { [method.toLowerCase()]: notify } },
    { components: { schemas: { ErrorBody: toSchema(protocol.ErrorBody) } } },
  );
}
