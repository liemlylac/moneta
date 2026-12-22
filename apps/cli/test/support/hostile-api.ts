import { z } from 'zod';

const Operation = z.enum(['pull', 'push', 'directory', 'members', 'serverKey']);
const Slot = z.object({
  operation: Operation,
  actor: z.string().regex(/^[a-z][a-z0-9-]*$/),
  call: z.int().min(1),
});
const Request = Slot.omit({ call: true }).extend({ input: z.unknown() }).strict();
const Warning = z.strictObject({
  id: z.string().regex(/^W(1b|5b|[1-9]|1\d|2[0-4])$/),
  spaceId: z.uuid().optional(),
  recordId: z.uuid().optional(),
  deviceId: z.uuid().optional(),
});
const Write = z.strictObject({ spaceId: z.uuid(), recordId: z.uuid(), version: z.int().min(1) });

export type Operation = z.infer<typeof Operation>;
export type ApiRequest = z.infer<typeof Request>;
export type Warning = z.infer<typeof Warning>;
export type Write = z.infer<typeof Write>;
export type Honest = (request: ApiRequest) => Promise<unknown>;
export interface Rule extends z.infer<typeof Slot> {
  // `baseline(n)` is a copy of the honest response to call n of the same operation and actor.
  mutate(response: unknown, baseline: (call: number) => unknown): unknown;
}

const slot = (operation: Operation, actor: string, call: number) =>
  `${operation} ${actor} ${String(call)}`;

export function createHostileApi(honest: Honest, rules: readonly Rule[] = []) {
  const scripted = new Map<string, Rule>();
  for (const rule of rules) {
    const { operation, actor, call } = Slot.parse(rule);
    const key = slot(operation, actor, call);
    if (scripted.has(key)) throw new Error(`duplicate rule: ${key}`);
    scripted.set(key, rule);
  }
  const counts = new Map<string, number>();
  const baselines = new Map<string, unknown>();
  const warnings: Warning[] = [];
  const writes: Write[] = [];

  return {
    async request(raw: ApiRequest): Promise<unknown> {
      const request = Request.parse(raw);
      const { operation, actor } = request;
      const call = (counts.get(`${operation} ${actor}`) ?? 0) + 1;
      counts.set(`${operation} ${actor}`, call);
      const key = slot(operation, actor, call);
      const response = structuredClone(await honest(structuredClone(request)));
      baselines.set(key, response);
      const rule = scripted.get(key);
      if (!rule) return structuredClone(response);
      const mutated = await rule.mutate(structuredClone(response), (n) => {
        const earlier = slot(operation, actor, n);
        if (!baselines.has(earlier)) throw new Error(`no baseline: ${earlier}`);
        return structuredClone(baselines.get(earlier));
      });
      return structuredClone(mutated);
    },
    calls: (operation: Operation, actor: string) => counts.get(`${operation} ${actor}`) ?? 0,
    warn: (warning: Warning) => void warnings.push(Warning.parse(warning)),
    write: (write: Write) => void writes.push(Write.parse(write)),
    warnings: () => structuredClone(warnings),
    writes: () => structuredClone(writes),
  };
}
