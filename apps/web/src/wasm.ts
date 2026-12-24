import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { z } from 'zod';

const PROBE = 42;

export const probeResultSchema = z.strictObject({
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  echo: z.literal(PROBE),
});

export type ProbeResult = z.infer<typeof probeResultSchema>;

interface ProbeDatabase {
  selectObject(sql: string, bind: number[]): unknown;
  close(): void;
}

export interface ProbeSqlite {
  oo1: { DB: new (filename: string, flags: string) => ProbeDatabase };
}

export async function probeSqlite(
  load: () => Promise<ProbeSqlite> = sqlite3InitModule,
): Promise<ProbeResult> {
  const sqlite3 = await load();
  const db = new sqlite3.oo1.DB(':memory:', 'c');
  try {
    const row = db.selectObject('select sqlite_version() as version, ? as echo', [PROBE]);
    return probeResultSchema.parse(row);
  } finally {
    db.close();
  }
}
