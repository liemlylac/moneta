/**
 * The only logging path allowed in the app. ESLint blocks `console.*` in `packages/**`
 * and `apps/**` so there is no second path.
 *
 * Two layers of protection:
 * 1. The `SafeLogContext` type — unknown fields are rejected at compile time.
 * 2. `redactContext()` — rejected at runtime, for data arriving through untyped paths.
 */

import { redactContext, scrubString, type SafeLogContext } from './redact.js';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  level: LogLevel;
  message: string;
  context: SafeLogContext;
}

export type LogSink = (entry: LogEntry) => void;

// `no-console` is disabled for this whole package in eslint.config.js — this is the console
// wrapper, and the only place in the repo allowed to call it.
const consoleSink: LogSink = ({ level, message, context }) => {
  const line = `[${level}] ${message}`;
  if (level === 'error') console.error(line, context);
  else if (level === 'warn') console.warn(line, context);
  else console.log(line, context);
};

let sink: LogSink = consoleSink;

/** Lets an app plug in pino (api) or its own mobile/web transport. */
export function setLogSink(next: LogSink): void {
  sink = next;
}

export function resetLogSink(): void {
  sink = consoleSink;
}

/**
 * `message` is cleaned too: template strings are the easiest way for ciphertext to slip in
 * (`` `record ${JSON.stringify(rec)}` ``).
 */
export function safeLog(level: LogLevel, message: string, context: SafeLogContext = {}): void {
  sink({ level, message: scrubString(message), context: redactContext(context) });
}

export const logger = {
  debug: (message: string, context?: SafeLogContext) => {
    safeLog('debug', message, context);
  },
  info: (message: string, context?: SafeLogContext) => {
    safeLog('info', message, context);
  },
  warn: (message: string, context?: SafeLogContext) => {
    safeLog('warn', message, context);
  },
  error: (message: string, context?: SafeLogContext) => {
    safeLog('error', message, context);
  },
} as const;
