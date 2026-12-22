import { Module, type DynamicModule } from '@nestjs/common';
import type { Storage } from './storage.js';

export const STORAGE = Symbol('STORAGE');

@Module({})
export class StorageModule {
  static forRoot(storage: Storage): DynamicModule {
    return {
      module: StorageModule,
      global: true,
      providers: [{ provide: STORAGE, useValue: storage }],
      exports: [STORAGE],
    };
  }
}
