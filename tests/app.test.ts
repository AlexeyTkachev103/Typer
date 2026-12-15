import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect, afterEach } from 'vitest';
import { createApp } from '../src/server/app';
import { ProviderConfigStore } from '../src/server/providerConfig';
import { FakeProvider } from './fake-provider';
import { MAX_SYNONYMIZER_TEXT } from '../src/shared/synonyms';
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
});
async function app(existing?: string) {
  const root = existing ?? (await mkdtemp(join(tmpdir(), 'quill-http-')));
  if (!existing) cleanup.push(() => rm(root, { recursive: true, force: true }));
  const a = await createApp({
    dataDir: root,
    provider: new FakeProvider(),
    providers: new ProviderConfigStore(join(root, 'config')),
    allowedOrigins: ['http://localhost:3000'],
    staticDir: undefined,
  });
  cleanup.push(() => a.close());
  await a.ready();
  return Object.assign(a, { root });
}
const local = { host: 'localhost:3000', origin: 'http://localhost:3000' };
it('saves the provider selection across restarts without returning the key', async () => {
  const key = 'sk-or-v1-private-key-9876';
  const first = await app();
  const saved = await first.inject({
    method: 'PUT',
    url: '/api/providers/openrouter',
    headers: local,
    payload: { apiKey: key, model: 'meta/llama', activate: true },
  });
  expect(saved.statusCode).toBe(200);
  expect(saved.body).not.toContain(key);
  await first.close();
  const second = await app(first.root);
  const view = await second.inject({
    url: '/api/providers',
    headers: { host: 'localhost:3000' },
  });
  expect(view.body).not.toContain(key);
  expect(view.json().active).toBe('openrouter');
  expect(
    view.json().providers.find((p: any) => p.id === 'openrouter'),
  ).toMatchObject({ model: 'meta/llama', hasKey: true, keyHint: '…9876' });
});
it('validates provider updates and requires a local origin', async () => {
  const a = await app();
  const put = (
    url: string,
    payload: Record<string, unknown>,
    headers: Record<string, string> = local,
  ) => a.inject({ method: 'PUT', url, headers, payload });
  expect(
    (
      await put(
        '/api/providers/ollama',
        { activate: true },
        {
          host: 'localhost:3000',
        },
      )
    ).statusCode,
  ).toBe(403);
  expect((await put('/api/providers/unknown', {})).statusCode).toBe(400);
  const invalid = await put('/api/providers/custom', { baseUrl: 'ftp://x' });
  expect(invalid.statusCode).toBe(400);
  expect(invalid.json().message).toMatch(/base URL/);
});
it('provides validated draft CRUD and rejects stale updates', async () => {
  const a = await app();
  const create = await a.inject({
    method: 'POST',
    url: '/api/documents',
    headers: { host: 'localhost:3000', origin: 'http://localhost:3000' },
    payload: { title: 'Test', text: 'Draft' },
  });
  expect(create.statusCode).toBe(201);
  const d = create.json();
  const put = await a.inject({
    method: 'PUT',
    url: '/api/documents/' + d.id,
    headers: { host: 'localhost:3000', origin: 'http://localhost:3000' },
    payload: { ...d, text: 'Updated', expectedRevision: 0 },
  });
  expect(put.statusCode).toBe(200);
  const stale = await a.inject({
    method: 'PUT',
    url: '/api/documents/' + d.id,
    headers: { host: 'localhost:3000', origin: 'http://localhost:3000' },
    payload: { ...d, expectedRevision: 0 },
  });
  expect(stale.statusCode).toBe(409);
});
it('rejects foreign origins, DNS-rebinding hosts and missing mutation origins', async () => {
  const a = await app();
  for (const headers of [
    { host: 'localhost:3000', origin: 'https://evil.example' },
    { host: 'evil.example', origin: 'http://localhost:3000' },
    { host: 'localhost:3000' },
  ]) {
    expect(
      (
        await a.inject({
          method: 'POST',
          url: '/api/documents',
          headers,
          payload: {},
        })
      ).statusCode,
    ).toBe(403);
  }
});
it('returns multiple grounded alternatives without saving the submitted text', async () => {
  const a = await app();
  const response = await a.inject({
    method: 'POST',
    url: '/api/synonyms',
    headers: local,
    payload: { text: 'A clear report. It explains the findings.' },
  });
  expect(response.statusCode).toBe(200);
  expect(response.json().groups).toMatchObject([
    {
      from: 2,
      to: 7,
      original: 'clear',
      variants: ['lucid', 'straightforward', 'easy to follow'],
    },
    { original: 'It explains the findings.' },
  ]);
  const drafts = await a.inject({ url: '/api/documents', headers: local });
  expect(drafts.json().documents).toEqual([]);
});
it('requires a local origin and bounds the text sent to the Synonymizer', async () => {
  const a = await app();
  const find = (text: string, headers: Record<string, string> = local) =>
    a.inject({
      method: 'POST',
      url: '/api/synonyms',
      headers,
      payload: { text },
    });
  expect((await find('clear', { host: local.host })).statusCode).toBe(403);
  expect((await find(' \n ')).statusCode).toBe(400);
  expect((await find('x'.repeat(MAX_SYNONYMIZER_TEXT + 1))).statusCode).toBe(
    400,
  );
});
it('keeps health available when AI is disconnected and validates input', async () => {
  const a = await app();
  expect(
    (
      await a.inject({
        url: '/api/health',
        headers: { host: 'localhost:3000' },
      })
    ).statusCode,
  ).toBe(200);
  expect(
    (
      await a.inject({
        method: 'POST',
        url: '/api/documents',
        headers: { host: 'localhost:3000', origin: 'http://localhost:3000' },
        payload: { title: 'a', text: 'x'.repeat(160001) },
      })
    ).statusCode,
  ).toBe(400);
});
