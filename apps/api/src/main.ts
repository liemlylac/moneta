import { createApp } from './app.js';

async function main(port: number) {
  const app = await createApp();
  await app.listen(port);
}

await main(8080);
