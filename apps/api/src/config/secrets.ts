import { readFile } from 'node:fs/promises';
import { ConfigError, dottedPath, type ConfigIssue } from './errors.js';

type Mapping = Record<string, unknown>;
type Trail = (string | number)[];

interface Target {
  parent: Mapping;
  name: string;
  trail: Trail;
}

function isMapping(value: unknown): value is Mapping {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function* targets(node: unknown, segments: string[], trail: Trail): Generator<Target> {
  const [segment, ...rest] = segments;
  if (segment === undefined || !isMapping(node)) return;
  if (rest.length === 0) {
    yield { parent: node, name: segment, trail: [...trail, segment] };
    return;
  }
  if (segment === '*') {
    for (const [key, child] of Object.entries(node)) yield* targets(child, rest, [...trail, key]);
    return;
  }
  const each = segment.endsWith('[]');
  const key = each ? segment.slice(0, -2) : segment;
  if (!Object.hasOwn(node, key)) return;
  const child = node[key];
  if (!each) {
    yield* targets(child, rest, [...trail, key]);
  } else if (Array.isArray(child)) {
    for (const [i, item] of child.entries()) yield* targets(item, rest, [...trail, key, i]);
  }
}

async function resolveTarget({ parent, name, trail }: Target): Promise<ConfigIssue | null> {
  const pathKey = `${name}_path`;
  if (!Object.hasOwn(parent, pathKey)) return null;
  const file = parent[pathKey];
  Reflect.deleteProperty(parent, pathKey);
  if (file === null) return null;

  const at = [...trail.slice(0, -1), pathKey];
  if (parent[name] !== undefined && parent[name] !== null) {
    return { key: dottedPath(trail), reason: `set either ${name} or ${pathKey}, not both` };
  }
  if (typeof file !== 'string' || file === '') {
    return { key: dottedPath(at), reason: 'expected a file path' };
  }
  try {
    parent[name] = (await readFile(file, 'utf8')).replace(/\r?\n$/, '');
    return null;
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === undefined) throw error;
    // The value is left out: an operator may have pasted the secret itself here.
    return { key: dottedPath(at), reason: `cannot read the file (${code})` };
  }
}

/**
 * Returns a copy of `raw` with each declared `<key>_path` replaced by the file's content at `<key>`.
 * A `[]` suffix means every array element, `*` every map entry.
 */
export async function resolveSecretPaths(
  raw: Mapping,
  declaredPaths: readonly string[],
): Promise<Mapping> {
  const config = structuredClone(raw);
  const issues: ConfigIssue[] = [];
  for (const declared of declaredPaths) {
    for (const target of targets(config, declared.split('.'), [])) {
      const issue = await resolveTarget(target);
      if (issue) issues.push(issue);
    }
  }
  if (issues.length > 0) throw new ConfigError(issues);
  return config;
}
