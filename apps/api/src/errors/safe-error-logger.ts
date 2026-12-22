import type { LoggerService } from '@nestjs/common';
import { safeLog } from '@moneta/observability';

export type ErrorLogger = Pick<LoggerService, 'error'>;

// Exception text and stack may carry request data (INVARIANT #3), so only class and code are kept.
export const safeErrorLogger: ErrorLogger = {
  error(exception: unknown) {
    const kind = exception instanceof Error ? exception.constructor.name : typeof exception;
    const code = (exception as { code?: unknown } | null | undefined)?.code;
    const suffix = typeof code === 'string' && /^[A-Z0-9_]+$/.test(code) ? ` ${code}` : '';
    safeLog('error', `unhandled exception: ${kind}${suffix}`);
  },
};
