import { Inject, Injectable, Optional, type OnModuleInit } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { FastifyInstance } from 'fastify';
import { CONFIG } from '../config/config.module.js';
import type { MonetaConfig } from '../config/schema.js';
import { DISCOVERY_PATH } from '../roles/unversioned.js';
import { SERVER_KEY } from '../server-key/server-key.module.js';
import type { ServerKeyStore } from '../server-key/server-key.js';
import { buildDiscoveryDocument } from './discovery-document.js';

// Registered on Fastify, because a Nest @Controller route cannot be left unmounted.
@Injectable()
export class DiscoveryController implements OnModuleInit {
  constructor(
    @Inject(HttpAdapterHost) private readonly host: HttpAdapterHost,
    @Optional() @Inject(CONFIG) private readonly config?: MonetaConfig,
    @Optional() @Inject(SERVER_KEY) private readonly serverKey?: ServerKeyStore,
  ) {}

  onModuleInit(): void {
    const { config, serverKey } = this;
    if (!config?.server.serve_discovery || !serverKey) return;
    const document = buildDiscoveryDocument(config, serverKey.current.publicKey);
    const fastify = this.host.httpAdapter.getInstance<FastifyInstance>();
    fastify.get(DISCOVERY_PATH, { config: { role: 'generic' } }, (_request, reply) => {
      void reply
        .header('cache-control', 'public, max-age=300')
        .header('access-control-allow-origin', '*')
        .send(document);
    });
  }
}
