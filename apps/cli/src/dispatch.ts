import { DeviceCert } from '@moneta/schema';
import { MemoryKeyStore } from '@moneta/crypto';
import { z } from 'zod';

const MAX_INPUT_BYTES = 1024 * 1024;
const TEST_EPOCH_MS = 1_700_000_000_000;

const Name = z.string().regex(/^[a-z][a-z0-9._-]{0,63}$/);
export const Script = z.strictObject({
  commands: z
    .array(
      z.strictObject({
        actor: Name,
        command: Name,
        args: z.record(z.string(), z.unknown()).default({}),
      }),
    )
    .min(1)
    .max(1000),
});

// Closed to ids, numbers and reason codes: a warning can never carry content (INVARIANT #3).
export const Warning = z.strictObject({
  id: z.string().regex(/^W([1-9]|1[0-9]|2[0-4]|1b|5b)$/),
  spaceId: z.uuidv7().optional(),
  recordId: z.uuidv7().optional(),
  deviceId: DeviceCert.shape.deviceId.optional(),
  seq: z.int().nonnegative().optional(),
  epoch: z.int().nonnegative().optional(),
  count: z.int().nonnegative().optional(),
  reason: z
    .string()
    .regex(/^[a-z_]{1,64}$/)
    .optional(),
});
export type Warning = z.infer<typeof Warning>;

export interface Command {
  args: z.ZodType;
  /** Must be closed: whatever it accepts is printed. */
  result: z.ZodType;
  run(args: unknown): Promise<unknown>;
}

export interface Session {
  commands: Readonly<Record<string, Command>>;
  close?(): Promise<void>;
}

export interface SessionContext {
  actor: string;
  keyStore: MemoryKeyStore;
  securityLevel: 'software';
  testMode: boolean;
  now: () => number;
  warn: (warning: Warning) => void;
}

export type SessionFactory = (context: SessionContext) => Promise<Session>;

export interface CliIo {
  argv: readonly string[];
  stdin: AsyncIterable<Uint8Array | string>;
  write(line: string): void;
  sessionFactory?: SessionFactory | undefined;
}

// Thrown errors may quote input or secrets, so only a fixed code ever reaches the output.
class CliError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

async function guard<T>(code: string, work: () => T | Promise<T>): Promise<T> {
  try {
    return await work();
  } catch {
    throw new CliError(code);
  }
}

async function readScript(stdin: CliIo['stdin']) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stdin) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > MAX_INPUT_BYTES) throw new CliError('input_too_large');
    chunks.push(bytes);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  const json = await guard('invalid_json', () => JSON.parse(text) as unknown);
  return guard('invalid_input', () => Script.parse(json));
}

export async function runCli(io: CliIo): Promise<number> {
  const emit = (line: object) => {
    io.write(`${JSON.stringify(line)}\n`);
  };
  const sessions = new Map<string, Session>();
  let at: { index?: number; actor: string; command?: string } | undefined;
  const state = { failed: false };
  // A call, so that one check does not narrow the next: warn() sets the flag during an await.
  const hasFailed = () => state.failed;
  const fail = (error: unknown) => {
    state.failed = true;
    emit({ type: 'error', code: error instanceof CliError ? error.code : 'internal', ...at });
  };

  try {
    const testMode = io.argv[0] === '--test-mode';
    if (io.argv.length > (testMode ? 1 : 0)) throw new CliError('bad_arguments');
    const { commands } = await readScript(io.stdin);
    const factory = io.sessionFactory;
    if (!factory) throw new CliError('no_session');
    let tick = TEST_EPOCH_MS;
    const now = testMode ? () => tick++ : () => Date.now();

    for (const [index, { actor, command: name, args }] of commands.entries()) {
      at = { index, actor, command: name };
      let session = sessions.get(actor);
      if (!session) {
        const keyStore = new MemoryKeyStore();
        // Fails here rather than by throwing, which the session could catch.
        const warn = (warning: Warning) => {
          const parsed = Warning.safeParse(warning);
          if (parsed.success) emit({ type: 'warning', actor, ...parsed.data });
          else fail(new CliError('invalid_warning'));
        };
        const context = { actor, keyStore, testMode, now, warn };
        session = await guard('session_failed', () =>
          factory({ ...context, securityLevel: keyStore.securityLevel() }),
        );
        sessions.set(actor, session);
        emit({ type: 'actor', actor, securityLevel: keyStore.securityLevel() });
      }
      const spec = Object.hasOwn(session.commands, name) ? session.commands[name] : undefined;
      if (!spec) throw new CliError('unknown_command');
      const input = await guard('invalid_args', () => spec.args.parse(args));
      // The factory may already have failed the run through warn().
      if (hasFailed()) break;
      const output = await guard('command_failed', () => spec.run(input));
      if (hasFailed()) break;
      // JSON.stringify throws on a bigint, so printing belongs inside the guard.
      await guard('invalid_result', () => {
        emit({ type: 'result', ...at, result: spec.result.parse(output) });
      });
    }
  } catch (error) {
    fail(error);
  }

  for (const [actor, session] of sessions) {
    at = { actor };
    try {
      await guard('close_failed', () => session.close?.());
    } catch (error) {
      fail(error);
    }
  }
  return state.failed ? 1 : 0;
}
