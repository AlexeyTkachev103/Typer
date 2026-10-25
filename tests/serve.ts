import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createApp } from '../src/server/app';
import { ProviderConfigStore } from '../src/server/providerConfig';
import { ProviderRouter } from '../src/server/providerRouter';
import { FakeProvider } from './fake-provider';
import { startFakeOpenAI } from './fixtures/fake-openai';
const dataDir = await mkdtemp(join(tmpdir(), 'quill-browser-'));
const providers = new ProviderConfigStore(join(dataDir, 'config'));
const fakeOpenAI = await startFakeOpenAI(3101);
const app = await createApp({
  dataDir,
  provider: new ProviderRouter(new FakeProvider(), providers),
  providers,
  allowedOrigins: ['http://127.0.0.1:3100'],
  staticDir: resolve('dist'),
});
await app.listen({ host: 'localhost', port: 3100 });
console.log('QUILL_TEST_READY');
process.once('SIGTERM', () => {
  fakeOpenAI.close();
  void app
    .close()
    .then(() => rm(dataDir, { recursive: true, force: true }))
    .then(() => process.exit(0));
});
