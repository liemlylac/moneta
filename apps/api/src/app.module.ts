import { Module, type DynamicModule, type ModuleMetadata } from '@nestjs/common';

@Module({})
export class AppModule {
  static register(imports: ModuleMetadata['imports'] = []): DynamicModule {
    return { module: AppModule, imports };
  }
}
