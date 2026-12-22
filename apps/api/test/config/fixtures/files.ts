import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

export const EXAMPLE = new URL('../../../../../moneta.example.yaml', import.meta.url);
export const fixture = (name: string) => new URL(name, import.meta.url);

/** Copies YAML files to a temp dir, pointing their relative secret paths at files created there. */
export async function prepare(
  sources: URL[],
  onTestFinished: (cleanup: () => Promise<void>) => void,
) {
  const dir = await mkdtemp(join(tmpdir(), 'moneta-config-'));
  onTestFinished(() => rm(dir, { recursive: true }));
  const paths: string[] = [];
  for (const source of sources) {
    const text = await readFile(source, 'utf8');
    for (const [, name = ''] of text.matchAll(/_path: secrets\/(\w+)/g)) {
      await writeFile(join(dir, name), `${name}-value\n`);
    }
    const path = join(dir, basename(source.pathname));
    await writeFile(path, text.replaceAll('_path: secrets/', `_path: ${dir}/`));
    paths.push(path);
  }
  return { dir, paths };
}
