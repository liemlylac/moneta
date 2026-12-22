import { readFile } from 'node:fs/promises';
import { isNode, LineCounter, parseDocument, visit, type Document } from 'yaml';
import { ConfigError, type ConfigIssue } from './errors.js';

export type RawConfig = Record<string, unknown>;

function isMapping(value: unknown): value is RawConfig {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function merge(base: RawConfig, over: RawConfig): RawConfig {
  const merged = new Map(Object.entries(base));
  for (const [key, value] of Object.entries(over)) {
    const previous = merged.get(key);
    merged.set(key, isMapping(previous) && isMapping(value) ? merge(previous, value) : value);
  }
  return Object.fromEntries(merged);
}

// Parser messages quote the source line, which may hold a secret: only codes and positions leave.
function position(lines: LineCounter, offset: number): string {
  const { line, col } = lines.linePos(offset);
  return `line ${String(line)}, column ${String(col)}`;
}

function structureIssues(file: string, doc: Document, lines: LineCounter): ConfigIssue[] {
  const issues: ConfigIssue[] = [];
  visit(doc, {
    // `{ password: abc,def }` makes a key of `def`; it must not reach an "unknown key" message.
    Pair(_, { key, value }) {
      if (value !== null) return;
      const at = isNode(key) && key.range ? `${position(lines, key.range[0])}: ` : '';
      issues.push({ key: file, reason: `${at}KEY_WITHOUT_VALUE` });
    },
    Alias(_, alias, path) {
      const target = alias.resolve(doc);
      if (target && !path.includes(target)) return;
      const code = target ? 'RECURSIVE_ALIAS' : 'UNRESOLVED_ALIAS';
      const at = alias.range ? `${position(lines, alias.range[0])}: ` : '';
      issues.push({ key: file, reason: `${at}${code}` });
    },
  });
  return issues;
}

function parseYaml(file: string, text: string): unknown {
  // With either variable set, `yaml` prints every token, secrets included, to stdout.
  delete process.env.LOG_STREAM;
  delete process.env.LOG_TOKENS;
  const lines = new LineCounter();
  try {
    const doc = parseDocument(text, {
      version: '1.2',
      schema: 'core',
      merge: false,
      resolveKnownTags: false,
      stringKeys: true,
      uniqueKeys: true,
      prettyErrors: false,
      logLevel: 'error',
      lineCounter: lines,
    });
    // Warnings are unresolved tags, whose values the parser silently replaces.
    const problems = [...doc.errors, ...doc.warnings];
    if (problems.length > 0) {
      throw new ConfigError(
        problems.map((p) => ({ key: file, reason: `${position(lines, p.pos[0])}: ${p.code}` })),
      );
    }
    const issues = structureIssues(file, doc, lines);
    if (issues.length > 0) throw new ConfigError(issues);
    return doc.toJS({ maxAliasCount: 100 }) as unknown;
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    const name = error instanceof Error ? error.name : 'unknown error';
    throw new ConfigError([{ key: file, reason: `cannot parse YAML (${name})` }]);
  }
}

async function readText(file: string): Promise<string> {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === undefined) throw error;
    throw new ConfigError([{ key: file, reason: `cannot read config file (${code})` }]);
  }
}

/** Unvalidated: later files override earlier ones; mappings merge, everything else is replaced. */
export async function readConfigFiles(paths: readonly string[]): Promise<RawConfig> {
  let config: RawConfig = {};
  for (const file of paths) {
    const value = parseYaml(file, await readText(file));
    if (value === null) continue;
    if (!isMapping(value)) {
      throw new ConfigError([{ key: file, reason: 'the top level must be a mapping' }]);
    }
    config = merge(config, value);
  }
  return config;
}
