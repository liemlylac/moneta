import {
  SAFE_LOG_FIELDS,
  safeLog,
  type LogLevel,
  type SafeLogContext,
  type SafeLogField,
} from '@moneta/observability';
import { z } from 'zod';
import { describeError, LOG_MESSAGES, type LogMessage } from './messages.js';

const id = z.uuid();
const counter = z.int().nonnegative();
const fields = {
  record_id: id,
  space_id: id,
  seq: counter,
  epoch: counter,
  device_id: id,
  author_device_id: id,
  timestamp: z.union([counter, z.iso.datetime({ offset: true })]),
} satisfies Record<SafeLogField, z.ZodType<string | number>>;
const levels = z.enum(['debug', 'info', 'warn', 'error']);
const messages = z.enum(LOG_MESSAGES);

export function logEvent(
  level: LogLevel,
  message: LogMessage,
  options: { error?: unknown; context?: SafeLogContext } = {},
): void {
  if (!levels.safeParse(level).success) return;
  const { error, context } = options;
  const event = messages.safeParse(message).data ?? 'framework.event';
  const safeContext: SafeLogContext = {};
  for (const field of SAFE_LOG_FIELDS) {
    const value: unknown = context && Object.getOwnPropertyDescriptor(context, field)?.value;
    const parsed = fields[field].safeParse(value);
    if (parsed.success) safeContext[field] = parsed.data;
  }
  if (!Object.hasOwn(options, 'error')) {
    safeLog(level, event, safeContext);
    return;
  }
  const { errorClass, code } = describeError(error);
  safeLog(level, `${event} ${errorClass} ${code}`, safeContext);
}
