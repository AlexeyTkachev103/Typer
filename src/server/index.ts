import { join, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { createApp } from './app';
import { createCodexProvider } from './codex';
import { ProviderConfigStore } from './providerConfig';
import { ProviderRouter } from './providerRouter';
const port = Number(process.env.QUILL_PORT ?? 3000);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw new Error('QUILL_PORT must be between 1024 and 65535.');
const dataDir = resolve(process.env.QUILL_DATA_DIR ?? 'data');
const providers = new ProviderConfigStore(join(dataDir, 'config'));
const provider = new ProviderRouter(
  await createCodexProvider(resolve('.runtime')),
  providers,
);
const app = await createApp({
  dataDir,
  provider,
  providers,
  allowedOrigins: [
    `http://localhost:${port}`,
    `http://127.0.0.1:${port}`,
    ...(process.env.NODE_ENV === 'development'
      ? ['http://localhost:5173', 'http://127.0.0.1:5173']
      : []),
  ],
  staticDir: existsSync('dist/index.html') ? resolve('dist') : undefined,
});
await app.listen({ host: 'localhost', port });
console.log(`Typer is ready at http://localhost:${port}`);
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => {
    void app.close().then(() => process.exit(0));
  });
