import { Controller, Get, Inject, NotFoundException, Optional, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { CONFIG } from '../config/config.module.js';
import type { MonetaConfig } from '../config/schema.js';
import { RoleRoute } from '../roles/role-route.js';
import { ROOT_PATH } from '../roles/unversioned.js';

@RoleRoute('generic')
@Controller(ROOT_PATH)
export class RootController {
  private readonly location: string | undefined;

  constructor(@Optional() @Inject(CONFIG) config?: MonetaConfig) {
    const url = config?.server.web_client_url;
    // A header cannot carry the non-ASCII characters a configured URL may have.
    if (url) this.location = new URL(url).href;
  }

  @Get()
  redirect(@Res() reply: FastifyReply): void {
    if (this.location === undefined) throw new NotFoundException();
    void reply.redirect(this.location, 302);
  }
}
