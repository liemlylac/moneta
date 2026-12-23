import { boot } from './boot.js';
import { ConfigError } from './config/index.js';
import { logEvent } from './telemetry/log-event.js';

function crash(error: unknown): void {
  logEvent('error', 'process.uncaught', { error });
  process.exit(1);
}

process.on('uncaughtException', crash);
process.on('unhandledRejection', crash);

try {
  await boot(process.argv.slice(2));
  logEvent('info', 'boot.started');
} catch (error) {
  logEvent('error', 'boot.failed', { error });
  const text = error instanceof ConfigError ? `${error.message}\n` : '';
  process.stderr.write(text, () => process.exit(1));
}
