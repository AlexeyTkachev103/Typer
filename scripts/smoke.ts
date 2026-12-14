import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createCodexProvider, publicError } from '../src/server/codex';
import { ProviderConfigStore } from '../src/server/providerConfig';
import { ProviderRouter } from '../src/server/providerRouter';
import { prepareUserData } from '../src/server/userData';
import { AppError, defaultSettings } from '../src/shared/contracts';
// Smoke-tests whichever provider is selected in Writing settings.
const { configDir, runtimeDir } = await prepareUserData();
const provider = new ProviderRouter(
  await createCodexProvider(runtimeDir),
  new ProviderConfigStore(configDir),
);
let report: Record<string, unknown> = {
  status: 'blocked',
  timestamp: new Date().toISOString(),
  firstTextMs: null,
  completedMs: null,
};
try {
  const status = await provider.status();
  if (!status.connected) throw new AppError(status.message);
  const text =
    'Scientific writing should distinguish observations from interpretations.';
  const start = performance.now();
  let firstMs: number | undefined;
  const result = await provider.generate(
    {
      requestId: 'smoke',
      documentId: 'synthetic-smoke',
      revision: 0,
      text,
      cursor: text.length,
      settings: {
        ...defaultSettings,
        brief:
          'Continue with two concise sentences about clear scientific communication. Do not introduce research findings.',
      },
    },
    new AbortController().signal,
    () => {
      firstMs ??= Math.round(performance.now() - start);
    },
  );
  if (!result.trim()) throw new Error('The provider returned no text.');
  report = {
    status: 'passed',
    provider: status.providerName,
    timestamp: new Date().toISOString(),
    firstTextMs: firstMs,
    completedMs: Math.round(performance.now() - start),
    text: result,
  };
} catch (e) {
  report.reason = publicError(e);
  process.exitCode = 1;
} finally {
  await writeFile(
    join(runtimeDir, 'smoke-result.json'),
    JSON.stringify(report, null, 2),
    { mode: 0o600 },
  );
  console.log(JSON.stringify(report));
  await provider.close();
}
