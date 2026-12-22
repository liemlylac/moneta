import { Module, type DynamicModule } from '@nestjs/common';
import type { ServerKeyStore } from './server-key.js';

export const SERVER_KEY = Symbol('SERVER_KEY');

@Module({})
export class ServerKeyModule {
  static forRoot(store: ServerKeyStore): DynamicModule {
    return {
      module: ServerKeyModule,
      global: true,
      providers: [{ provide: SERVER_KEY, useValue: store }],
      exports: [SERVER_KEY],
    };
  }
}
