import type { LoggerService } from '@nestjs/common';
import { logEvent } from '../telemetry/log-event.js';

export type ErrorLogger = Pick<LoggerService, 'error'>;

export const safeErrorLogger: ErrorLogger = {
  error(error: unknown) {
    logEvent('error', 'request.failed', { error });
  },
};
