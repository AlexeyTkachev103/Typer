import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createCodexProvider, publicError } from '../src/server/codex';
import { defaultSettings } from '../src/shared/contracts';
const provider = await createCodexProvider(resolve('.runtime'));
let report: Record<string, unknown> = {
  status: 'blocked',
  timestamp: new Date().toISOString(),
  firstTextMs: null,
  completedMs: null,
};
try {
  const status = await provider.status();
  if (!status.connected) throw new Error(status.message);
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
  if (!result.trim()) throw new Error('Codex returned no text.');
  report = {
    status: 'passed',
    timestamp: new Date().toISOString(),
    firstTextMs: firstMs,
    completedMs: Math.round(performance.now() - start),
    text: result,
  };
} catch (e) {
  report.reason = publicError(e);
  process.exitCode = 1;
} finally {
  await mkdir('.runtime', { recursive: true });
  await writeFile(
    '.runtime/smoke-result.json',
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report));
  await provider.close();
}
