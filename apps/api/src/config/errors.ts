import type { ZodError, ZodIssue } from 'zod';

export interface ConfigIssue {
  key: string;
  reason: string;
}

export class ConfigError extends Error {
  constructor(readonly issues: readonly ConfigIssue[]) {
    super(['Invalid configuration:', ...issues.map((i) => `  ${i.key}: ${i.reason}`)].join('\n'));
    this.name = 'ConfigError';
  }
}

export function dottedPath(segments: readonly (string | number)[]): string {
  if (segments.length === 0) return '(root)';
  // A mistyped `password:secret` becomes a key, so only key-shaped text is echoed.
  return segments
    .map((s) => (/^[A-Za-z0-9_.-]{1,64}$/.test(String(s)) ? String(s) : '<malformed key>'))
    .join('.');
}

function toIssues(issue: ZodIssue): ConfigIssue[] {
  if (issue.code === 'unrecognized_keys') {
    return issue.keys.map((k) => ({ key: dottedPath([...issue.path, k]), reason: 'unknown key' }));
  }
  // Zod puts the received value into this message.
  const reason =
    issue.code === 'invalid_enum_value'
      ? `expected one of: ${issue.options.join(', ')}`
      : issue.message;
  return [{ key: dottedPath(issue.path), reason }];
}

export function configErrorFromZod(error: ZodError): ConfigError {
  return new ConfigError(error.issues.flatMap(toIssues));
}
