import { Inject, Injectable, Module } from '@nestjs/common';
import { expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { CONFIG, ConfigModule } from '../../src/config/config.module.js';
import { monetaConfigSchema, type MonetaConfig } from '../../src/config/schema.js';

@Injectable()
class Probe {
  constructor(@Inject(CONFIG) readonly config: MonetaConfig) {}
}

// Does not import ConfigModule: the token has to be global.
@Module({ providers: [Probe] })
class ProbeModule {}

const config = (server_name: string) =>
  monetaConfigSchema.parse({ server: { server_name }, storage: { driver: 'memory' } });

it('provides each app with its own config object', async ({ onTestFinished }) => {
  const configs = [config('a.example.com'), config('b.example.com')];
  for (const given of configs) {
    const app = await createApp({ modules: [ConfigModule.forRoot(given), ProbeModule] });
    onTestFinished(() => app.close());
    expect(app.get(Probe).config).toBe(given);
  }
});

it('leaves CONFIG unresolved without forRoot', async () => {
  await expect(createApp({ modules: [ProbeModule] })).rejects.toThrow('CONFIG');
});
