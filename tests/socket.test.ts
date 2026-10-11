import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { it, expect } from 'vitest';
import { createApp } from '../src/server/app';
import { FakeProvider } from './fake-provider';
import { defaultSettings, type SuggestionEvent } from '../src/shared/contracts';
it('streams identified suggestions, cancels them and rejects foreign WebSocket origins', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'quill-ws-'));
  const app = await createApp({
    dataDir,
    provider: new FakeProvider(),
    allowedOrigins: ['http://localhost:3000'],
  });
  try {
    await app.ready();
    await expect(
      app.injectWS('/api/suggestions', {
        headers: { host: 'localhost:3000', origin: 'https://foreign.example' },
      }),
    ).rejects.toThrow();
    const ws = await app.injectWS('/api/suggestions', {
      headers: { host: 'localhost:3000', origin: 'http://localhost:3000' },
    });
    const events: SuggestionEvent[] = [];
    ws.on('message', (raw) => events.push(JSON.parse(raw.toString())));
    const request = {
      requestId: 'r1',
      documentId: 'd',
      revision: 1,
      text: 'Draft.',
      cursor: 6,
      settings: defaultSettings,
    };
    const done = new Promise<void>((resolve) =>
      ws.on('message', (raw) => {
        if (JSON.parse(raw.toString()).type === 'done') resolve();
      }),
    );
    ws.send(JSON.stringify({ type: 'suggest', request }));
    await done;
    expect(events.filter((e) => e.type === 'delta').length).toBe(2);
    expect(events.at(-1)).toMatchObject({
      requestId: 'r1',
      revision: 1,
      type: 'done',
    });
    const cancelled = once(ws, 'message');
    ws.send(
      JSON.stringify({
        type: 'suggest',
        request: { ...request, requestId: 'r2' },
      }),
    );
    ws.send(JSON.stringify({ type: 'cancel', requestId: 'r2' }));
    expect(JSON.parse((await cancelled)[0].toString()).type).toBe('cancelled');
    ws.terminate();
  } finally {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
