import {
  mkdtemp,
  rm,
  readFile,
  readdir,
  stat,
  writeFile,
  mkdir,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect, beforeEach, afterEach } from 'vitest';
import { ProviderConfigStore } from '../src/server/providerConfig';
import { DocumentStore } from '../src/server/store';
const key = 'sk-or-test-1234567890abcd';
let root: string;
let dir: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'quill-providers-'));
  dir = join(root, 'config');
});
afterEach(() => rm(root, { recursive: true, force: true }));
it('starts with Codex and the account-default model', async () => {
  const store = new ProviderConfigStore(dir);
  const view = await store.view();
  expect(view.active).toBe('codex');
  expect(view.providers.find((p) => p.id === 'codex')?.model).toBe('');
  expect(view.providers.find((p) => p.id === 'ollama')?.baseUrl).toBe(
    'http://127.0.0.1:11434/v1',
  );
  expect(view.providers.find((p) => p.id === 'ollamacloud')).toMatchObject({
    label: 'Ollama Cloud',
    baseUrl: 'https://ollama.com/v1',
    keyRequired: true,
  });
  expect((await store.active()).id).toBe('codex');
});
it('remembers Ollama Cloud with its key and cloud model', async () => {
  await new ProviderConfigStore(dir).update('ollamacloud', {
    apiKey: key,
    model: 'glm-5.2',
    activate: true,
  });
  expect(await new ProviderConfigStore(dir).active()).toMatchObject({
    id: 'ollamacloud',
    baseUrl: 'https://ollama.com/v1',
    apiKey: key,
    model: 'glm-5.2',
  });
});
it('remembers the active provider, per-provider models and keys across restarts', async () => {
  const store = new ProviderConfigStore(dir);
  await store.update('openrouter', {
    apiKey: key,
    model: 'anthropic/claude-sonnet',
    activate: true,
  });
  await store.update('ollama', { model: 'llama3.2' });
  const reopened = new ProviderConfigStore(dir);
  const view = await reopened.view();
  expect(view.active).toBe('openrouter');
  const openrouter = view.providers.find((p) => p.id === 'openrouter')!;
  expect(openrouter).toMatchObject({
    model: 'anthropic/claude-sonnet',
    hasKey: true,
    keyHint: '…abcd',
  });
  expect(view.providers.find((p) => p.id === 'ollama')?.model).toBe('llama3.2');
  expect(await reopened.active()).toMatchObject({
    id: 'openrouter',
    apiKey: key,
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'anthropic/claude-sonnet',
  });
});
it('never exposes keys in the browser view and writes a private file', async () => {
  const store = new ProviderConfigStore(dir);
  const view = await store.update('openai', { apiKey: key, activate: true });
  expect(JSON.stringify(view)).not.toContain(key);
  const file = join(dir, 'providers.json');
  expect((await stat(file)).mode & 0o777).toBe(0o600);
  expect((await stat(dir)).mode & 0o777).toBe(0o700);
  expect(await readFile(file, 'utf8')).toContain(key);
  expect((await readdir(dir)).filter((f) => f.endsWith('.tmp'))).toEqual([]);
});
it('keeps a saved key when the field is blank and removes it on request', async () => {
  const store = new ProviderConfigStore(dir);
  await store.update('groq', { apiKey: key });
  await store.update('groq', { apiKey: '', model: 'llama-3.3-70b' });
  expect(
    (await store.view()).providers.find((p) => p.id === 'groq'),
  ).toMatchObject({ hasKey: true, model: 'llama-3.3-70b' });
  await store.update('groq', { clearKey: true });
  expect(
    (await store.view()).providers.find((p) => p.id === 'groq')?.hasKey,
  ).toBe(false);
});
it('normalizes base URLs and rejects unsafe ones', async () => {
  const store = new ProviderConfigStore(dir);
  await store.update('custom', { baseUrl: 'http://127.0.0.1:8080/v1/' });
  expect(
    (await store.view()).providers.find((p) => p.id === 'custom')?.baseUrl,
  ).toBe('http://127.0.0.1:8080/v1');
  for (const baseUrl of [
    'ftp://example.com',
    'https://user:pass@example.com/v1',
    'https://example.com/v1?token=x',
    'not a url',
  ])
    await expect(store.update('custom', { baseUrl })).rejects.toMatchObject({
      statusCode: 400,
    });
  await expect(
    store.update('custom', { baseUrl: 'http://example.com/v1', apiKey: key }),
  ).rejects.toMatchObject({ statusCode: 400 });
  await expect(store.update('codex', { apiKey: key })).rejects.toMatchObject({
    statusCode: 400,
  });
  await expect(store.update('custom', { unknown: true })).rejects.toMatchObject(
    { statusCode: 400 },
  );
});
it('preserves a damaged configuration file and falls back to Codex', async () => {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'providers.json'), '{');
  const store = new ProviderConfigStore(dir);
  const view = await store.view();
  expect(view.active).toBe('codex');
  expect(view.warning).toMatch(/could not be read/);
  const files = await readdir(dir);
  expect(files.some((f) => f.startsWith('providers.json.corrupt-'))).toBe(true);
});
it('does not make the draft library report a damaged draft', async () => {
  const documents = new DocumentStore(root);
  await documents.init();
  await new ProviderConfigStore(dir).update('ollama', { activate: true });
  await documents.create();
  await documents.list();
  expect(documents.warnings).toEqual([]);
});
