import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { runCli, type SessionFactory } from './dispatch.js';

export async function main(sessionFactory?: SessionFactory): Promise<void> {
  process.exitCode = await runCli({
    argv: process.argv.slice(2),
    stdin: process.stdin,
    write: (line) => {
      process.stdout.write(line);
    },
    sessionFactory,
  });
}

// No session binding ships yet: run directly, the CLI reports no_session.
const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(realpathSync(entry)).href) {
  await main();
}
