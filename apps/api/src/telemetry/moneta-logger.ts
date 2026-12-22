import type { LoggerService } from '@nestjs/common';
import { setLogSink, type LogLevel } from '@moneta/observability';
import type { MonetaConfig } from '../config/schema.js';
import { logEvent } from './log-event.js';

type Logging = MonetaConfig['observability']['logging'];
type Overrides = MonetaConfig['instance']['logging'];

const priority: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };

export class MonetaLogger implements LoggerService {
  constructor(
    private readonly logging: Logging,
    private readonly overrides?: Overrides,
  ) {}

  log(...args: unknown[]): void {
    this.emit('info', args);
  }

  error(...args: unknown[]): void {
    this.emit('error', args);
  }

  warn(...args: unknown[]): void {
    this.emit('warn', args);
  }

  debug(...args: unknown[]): void {
    this.emit('debug', args);
  }

  verbose(...args: unknown[]): void {
    this.emit('debug', args);
  }

  fatal(...args: unknown[]): void {
    this.emit('error', args);
  }

  private emit(level: LogLevel, args: unknown[]): void {
    const context = args.length > 1 ? args.at(-1) : undefined;
    let threshold = this.overrides?.level ?? this.logging.level;
    if (typeof context === 'string') {
      for (const modules of [this.overrides?.modules, this.logging.modules]) {
        if (modules && Object.hasOwn(modules, context)) {
          threshold = modules[context] ?? threshold;
          break;
        }
      }
    }
    if (priority[level] < priority[threshold]) return;
    const error = args.find((arg) => arg instanceof Error);
    logEvent(level, 'framework.event', error === undefined ? undefined : { error });
  }
}

export function installLogSink(logging: Logging, overrides?: Overrides): void {
  const format = overrides?.format ?? logging.format;
  setLogSink((entry) => {
    const line =
      format === 'json'
        ? JSON.stringify(entry)
        : `[${entry.level}] ${entry.message} ${JSON.stringify(entry.context)}`;
    process.stdout.write(`${line}\n`);
  });
}
