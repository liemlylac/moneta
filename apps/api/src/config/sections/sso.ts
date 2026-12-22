import { z } from 'zod';

const httpsUrl = z.url({ protocol: /^https$/, error: 'expected an https: URL' });

const redirect = z
  .string()
  .refine((url) => URL.canParse(url), 'expected an origin or a URL with a scheme');

const native = z
  .object({
    enabled: z.boolean().default(true),
    client_ids: z.array(z.string().min(1)).default([]),
  })
  .strict()
  .prefault({});

// OpenID Connect Discovery 1.0 metadata names.
const ENDPOINTS = ['authorization_endpoint', 'token_endpoint', 'jwks_uri'] as const;

const browserProvider = z
  .object({
    id: z.string().regex(/^[a-z0-9_-]+$/, 'expected only a-z, 0-9, "_" and "-"'),
    name: z.string().min(1),
    issuer: httpsUrl,
    discover: z.boolean().default(true),
    client_id: z.string().min(1),
    client_secret: z.string().min(1),
    scopes: z.array(z.string().min(1)).min(1).default(['openid', 'email']),
    pkce: z.literal('always').default('always'),
    authorization_endpoint: httpsUrl.optional(),
    token_endpoint: httpsUrl.optional(),
    jwks_uri: httpsUrl.optional(),
  })
  .strict()
  .superRefine((provider, ctx) => {
    for (const key of ENDPOINTS) {
      if (provider.discover === (provider[key] === undefined)) continue;
      const message = provider.discover
        ? 'only with discover: false'
        : 'required without discovery';
      ctx.addIssue({ code: 'custom', path: [key], message });
    }
  });

export const ssoSchema = z
  .object({
    native: z.object({ google: native, apple: native }).strict().prefault({}),
    browser_providers: z
      .array(browserProvider)
      .default([])
      .superRefine((providers, ctx) => {
        const ids = providers.map((provider) => provider.id);
        for (const [index, id] of ids.entries()) {
          if (ids.indexOf(id) === index) continue;
          ctx.addIssue({ code: 'custom', path: [index, 'id'], message: 'duplicate provider id' });
        }
      }),
    allowed_client_redirects: z.array(redirect).default([]),
  })
  .strict()
  .prefault({});

export type SsoConfig = z.infer<typeof ssoSchema>;

export const secretPaths: readonly string[] = ['sso.browser_providers[].client_secret'];
