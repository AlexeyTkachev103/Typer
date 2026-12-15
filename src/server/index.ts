import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { createApp } from './app';
import { createCodexProvider } from './codex';
import { ProviderConfigStore } from './providerConfig';
import { ProviderRouter } from './providerRouter';
import { prepareUserData } from './userData';
const port = Number(process.env.QUILL_PORT ?? 3000);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw new Error('QUILL_PORT must be between 1024 and 65535.');
const development =
  process.argv.includes('--dev') || process.env.NODE_ENV === 'development';
const { dataDir, configDir, runtimeDir } = await prepareUserData();
const providers = new ProviderConfigStore(configDir);
const provider = new ProviderRouter(
  await createCodexProvider(runtimeDir),
  providers,
);
const app = await createApp({
  dataDir,
  provider,
  providers,
  allowedOrigins: [
    `http://localhost:${port}`,
    `http://127.0.0.1:${port}`,
    ...(development ? ['http://localhost:5173', 'http://127.0.0.1:5173'] : []),
  ],
  staticDir: existsSync('dist/index.html') ? resolve('dist') : undefined,
});
await app.listen({ host: 'localhost', port });
console.log(`Typer is ready at http://localhost:${port}`);
console.log(`Private data folder: ${dataDir}`);
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => {
    void app.close().then(() => process.exit(0));
  });
