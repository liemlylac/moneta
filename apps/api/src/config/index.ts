import { configErrorFromZod } from './errors.js';
import { readConfigFiles } from './load.js';
import { monetaConfigSchema, secretPaths, type MonetaConfig } from './schema.js';
import { resolveSecretPaths } from './secrets.js';

export { CONFIG, ConfigModule } from './config.module.js';
export { ConfigError, type ConfigIssue } from './errors.js';
export { monetaConfigSchema, secretPaths, type MonetaConfig } from './schema.js';

export async function loadConfig(paths: string[]): Promise<MonetaConfig> {
  const raw = await resolveSecretPaths(await readConfigFiles(paths), secretPaths);
  const result = monetaConfigSchema.safeParse(raw);
  if (!result.success) throw configErrorFromZod(result.error);
  return result.data;
}
