import { z } from 'zod';
import { spaceId, type SpaceId } from '../keys.js';
import { memberEvents, transitionSchema } from '../memory/spaces.js';
import type { Space, Spaces, SpaceTransition } from '../ports/spaces.js';
import { query, type Queryable } from './client.js';
import type { Run } from './users.js';

export async function readSpace(run: Run, id: SpaceId): Promise<Space | undefined> {
  const row = (
    await run<{
      revision: string;
      kind: string;
      parent_space_id: string | null;
      epoch: number | null;
      members: unknown;
    }>(
      `select revision,kind,parent_space_id,epoch,
    (select jsonb_agg(jsonb_build_object('userId',user_id,'serverName',server_name,'role',role)
      order by position) from space_members where space_id=$1) as members
    from spaces where space_id=$1`,
      [id],
    )
  ).rows[0];
  if (!row) return undefined;
  return {
    kind: z.enum(['ledger', 'personal', 'chat']).parse(row.kind),
    revision: z.int().positive().parse(Number(row.revision)),
    ...(row.parent_space_id !== null && { parentSpaceId: spaceId(row.parent_space_id) }),
    ...(row.epoch === null
      ? { members: [] }
      : transitionSchema.parse({ epoch: row.epoch, members: row.members })),
  };
}

export function createSpaces(db: Queryable): Spaces {
  const run: Run = (sql, params = []) => query(db, sql, params);
  return { get: (id) => readSpace(run, id) };
}

export async function applyTransition(
  run: Run,
  id: SpaceId,
  previous: Space | undefined,
  next: SpaceTransition,
) {
  await run('update spaces set revision=$2, epoch=$3 where space_id=$1', [
    id,
    (previous?.revision ?? 0) + 1,
    next.epoch,
  ]);
  if (previous) await run('delete from space_members where space_id=$1', [id]);
  await run(
    `insert into space_members (space_id,user_id,server_name,role,position)
    select $1, "userId", "serverName", role, position
    from jsonb_to_recordset($2::jsonb) as m("userId" text, "serverName" text, role text, position int)`,
    [id, JSON.stringify(next.members.map((m, position) => ({ ...m, position })))],
  );
  return memberEvents(previous?.members ?? [], next.members);
}
