import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect, afterEach } from 'vitest';
import { createApp } from '../src/server/app';
import { FakeProvider } from './fake-provider';
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
});
async function app() {
  const root = await mkdtemp(join(tmpdir(), 'quill-http-'));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const a = await createApp({
    dataDir: root,
    provider: new FakeProvider(),
    allowedOrigins: ['http://localhost:3000'],
    staticDir: undefined,
  });
  cleanup.push(() => a.close());
  await a.ready();
  return a;
}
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
