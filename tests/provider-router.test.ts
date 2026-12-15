import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect, beforeEach, afterEach } from 'vitest';
import { ProviderRouter } from '../src/server/providerRouter';
import { ProviderConfigStore } from '../src/server/providerConfig';
import { publicError } from '../src/server/codex';
import { FakeProvider } from './fake-provider';
import {
  AppError,
  defaultSettings,
  type SuggestionRequest,
  type WritingRequest,
} from '../src/shared/contracts';
const request: SuggestionRequest = {
  requestId: 'r',
  documentId: 'd',
  revision: 0,
  text: 'Draft.',
  cursor: 6,
  settings: { ...defaultSettings, model: 'stale-per-draft-model' },
};
class RecordingCodex extends FakeProvider {
  models: string[] = [];
  closed = 0;
  async generate(
    r: WritingRequest,
    signal: AbortSignal,
    onDelta: (s: string) => void,
  ) {
    this.models.push(r.settings.model);
    return super.generate(r, signal, onDelta);
  }
  async close() {
    this.closed++;
  }
}
let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'quill-router-'));
});
afterEach(() => rm(root, { recursive: true, force: true }));
function setup() {
  const codex = new RecordingCodex();
  const config = new ProviderConfigStore(root);
  const urls: string[] = [];
  const router = new ProviderRouter(codex, config, (async (url: string) => {
    urls.push(String(url));
    if (String(url).endsWith('/models'))
      return Response.json({ data: [{ id: 'llama3.2' }] });
    return new Response(
      'data: {"choices":[{"delta":{"content":" From Ollama."}}]}\n\ndata: [DONE]\n\n',
      { headers: { 'content-type': 'text/event-stream' } },
    );
  }) as typeof fetch);
  return { codex, config, router, urls };
}
it('uses Codex with the globally selected model by default', async () => {
  const { codex, config, router } = setup();
  await config.update('codex', { model: 'gpt-chosen' });
  await router.generate(request, new AbortController().signal, () => {});
  expect(codex.models).toEqual(['gpt-chosen']);
  expect(await router.status()).toMatchObject({
    connected: true,
    provider: 'codex',
    providerName: 'Codex',
  });
});
it('routes to the active provider and releases Codex after switching', async () => {
  const { codex, config, router, urls } = setup();
  await router.generate(request, new AbortController().signal, () => {});
  await config.update('ollama', { model: 'llama3.2', activate: true });
  const text = await router.generate(
    request,
    new AbortController().signal,
    () => {},
  );
  expect(text).toBe(' From Ollama.');
  expect(urls).toEqual(['http://127.0.0.1:11434/v1/chat/completions']);
  expect(codex.closed).toBe(1);
  expect(await router.status()).toMatchObject({
    connected: true,
    provider: 'ollama',
    providerName: 'Ollama',
    models: [{ id: 'llama3.2' }],
  });
  await config.update('codex', { activate: true });
  await router.generate(request, new AbortController().signal, () => {});
  expect(codex.models).toHaveLength(2);
});
it('keeps safe provider messages instead of rewriting them as Codex login errors', () => {
  expect(
    publicError(
      new AppError(
        'OpenRouter rejected the API key. Update it in Writing settings.',
      ),
    ),
  ).toBe('OpenRouter rejected the API key. Update it in Writing settings.');
  expect(publicError(new Error('invalid token'))).toMatch(/codex login/);
});
