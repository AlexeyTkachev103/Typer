import { it, expect } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { request } from 'node:http';
import { once } from 'node:events';
import WebSocket from 'ws';
import { createApp } from '../src/server/app';
import { FakeProvider } from './fake-provider';
it('serves HTTP and WebSocket upgrades on every localhost address, without a public bind', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'quill-loopback-'));
  const app = await createApp({
    dataDir,
    provider: new FakeProvider(),
    allowedOrigins: ['http://localhost:3000'],
  });
  try {
    await app.listen({ host: 'localhost', port: 0 });
    const addresses = app.addresses();
    expect(addresses.length).toBeGreaterThan(0);
    for (const address of addresses) {
      expect(['127.0.0.1', '::1']).toContain(address.address);
      const host = address.address.includes(':')
        ? '[' + address.address + ']'
        : address.address;
      const base = host + ':' + address.port;
      const code = await new Promise<number | undefined>((resolve, reject) => {
        const r = request(
          'http://' + base + '/api/health',
          { headers: { Host: 'localhost:3000' } },
          (res) => {
            res.resume();
            resolve(res.statusCode);
          },
        );
        r.on('error', reject);
        r.end();
      });
      expect(code).toBe(200);
      const ws = new WebSocket('ws://' + base + '/api/suggestions', {
        origin: 'http://localhost:3000',
        headers: { Host: 'localhost:3000' },
      });
      await once(ws, 'open');
      ws.close();
      await once(ws, 'close');
    }
  } finally {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
