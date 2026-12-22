import type { ServerName } from '../keys.js';

export interface ServerMeta {
  getServerName(): Promise<ServerName | undefined>;
  putServerNameIfAbsent(name: ServerName): Promise<ServerName>;
  getOrCreate(key: string, value: string): Promise<string>;
}
