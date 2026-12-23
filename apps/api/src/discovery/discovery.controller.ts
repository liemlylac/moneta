import { Controller, Get, Inject, NotFoundException, Optional, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { CONFIG } from '../config/config.module.js';
import type { MonetaConfig } from '../config/schema.js';
import { RoleRoute } from '../roles/role-route.js';
import { DISCOVERY_PATH } from '../roles/unversioned.js';
import { SERVER_KEY } from '../server-key/server-key.module.js';
import type { ServerKeyStore } from '../server-key/server-key.js';
import { buildDiscoveryDocument } from './discovery-document.js';

@RoleRoute('generic')
@Controller(DISCOVERY_PATH)
export class DiscoveryController {
  private readonly document: Record<string, unknown> | undefined;

  constructor(
    @Optional() @Inject(CONFIG) config?: MonetaConfig,
    @Optional() @Inject(SERVER_KEY) serverKey?: ServerKeyStore,
  ) {
    if (config?.server.serve_discovery && serverKey) {
      this.document = buildDiscoveryDocument(config, serverKey.current.publicKey);
    }
  }

  @Get()
  get(@Res({ passthrough: true }) reply: FastifyReply): Record<string, unknown> {
    if (!this.document) throw new NotFoundException();
    reply.header('cache-control', 'public, max-age=300');
    reply.header('access-control-allow-origin', '*');
    return this.document;
  }
}
