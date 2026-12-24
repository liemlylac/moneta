import type { BootContext } from '../boot.js';
import { ConfigError } from '../config/index.js';
import { serverName, type ServerName } from '../storage/index.js';

// A ConfigError, because main prints only those for the operator.
export class ServerNameMismatchError extends ConfigError {
  constructor(configured: ServerName, stored: ServerName) {
    const reason =
      `is "${configured}" but this database belongs to "${stored}"; ` +
      `keep "${stored}" and change server.public_base_url instead`;
    super([{ key: 'server.server_name', reason }]);
    this.name = 'ServerNameMismatchError';
  }
}

// Validated before the write, because a stored name can never be changed.
function parseServerName(name: string): ServerName {
  try {
    return serverName(name);
  } catch {
    throw new ConfigError([{ key: 'server.server_name', reason: 'not a usable server name' }]);
  }
}

export async function serverNameLockCheck({ config, storage }: BootContext): Promise<void> {
  const configured = parseServerName(config.server.server_name);
  const stored = await storage.serverMeta.putServerNameIfAbsent(configured);
  if (stored !== configured) throw new ServerNameMismatchError(configured, stored);
}
