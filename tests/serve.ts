import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createApp } from '../src/server/app';
import { FakeProvider } from './fake-provider';
const dataDir = await mkdtemp(join(tmpdir(), 'quill-browser-'));
const app = await createApp({
  dataDir,
  provider: new FakeProvider(),
  allowedOrigins: ['http://127.0.0.1:3100'],
  staticDir: resolve('dist'),
});
await app.listen({ host: 'localhost', port: 3100 });
console.log('QUILL_TEST_READY');
process.once('SIGTERM', () => {
  void app
    .close()
    .then(() => rm(dataDir, { recursive: true, force: true }))
    .then(() => process.exit(0));
});
