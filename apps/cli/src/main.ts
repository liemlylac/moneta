import { existsSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { runCli, type SessionFactory } from './dispatch.js';

// Node would print the message and stack, which may quote secrets.
function crash(): void {
  process.stdout.write(`${JSON.stringify({ type: 'error', code: 'internal' })}\n`, () => {
    process.exit(1);
  });
}

export async function main(sessionFactory?: SessionFactory): Promise<void> {
  process.on('uncaughtException', crash);
  process.on('unhandledRejection', crash);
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
// `node dist/main` leaves the extension out of argv[1].
const isEntry = (path: string) =>
  existsSync(path) && pathToFileURL(realpathSync(path)).href === import.meta.url;
if (entry !== undefined && (isEntry(entry) || isEntry(`${entry}.js`))) {
  await main();
}
