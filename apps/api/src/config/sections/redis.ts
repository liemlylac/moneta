import { z } from 'zod';

const optionalText = z.string().min(1).nullable().default(null);

export type RedisConnection =
  | { kind: 'socket'; path: string }
  | { kind: 'cluster'; nodes: string[] }
  | { kind: 'tcp'; host: string; port: number };

export const redisSchema = z
  .object({
    host: z.string().min(1).default('localhost'),
    port: z.number().int().min(1).max(65535).default(6379),
    path: optionalText,
    cluster_nodes: z.array(z.string().min(1)).default([]),
    username: optionalText,
    password: optionalText,
    db: z.number().int().min(0).default(0),
    tls: z.boolean().default(false),
    ca_file: optionalText,
    certificate_file: optionalText,
    private_key_file: optionalText,
  })
  .strict()
  .transform(({ host, port, path, cluster_nodes, ...redis }) => {
    let connection: RedisConnection = { kind: 'tcp', host, port };
    if (path !== null) connection = { kind: 'socket', path };
    else if (cluster_nodes.length > 0) connection = { kind: 'cluster', nodes: cluster_nodes };
    return { ...redis, connection };
  })
  .prefault({});

export type RedisConfig = z.infer<typeof redisSchema>;

export const secretPaths: readonly string[] = ['redis.password'];
