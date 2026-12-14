import { createServer } from 'node:http';
import { setTimeout } from 'node:timers/promises';
export const FAKE_OPENAI_KEY = 'test-provider-key-0042';
/** Minimal OpenAI-compatible endpoints for browser tests. They never contact a real provider. */
export async function startFakeOpenAI(port: number) {
  const server = createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/ollama/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({ data: [{ id: 'gemma3:4b' }, { id: 'qwen3:8b' }] }),
      );
      return;
    }
    if (req.headers.authorization !== 'Bearer ' + FAKE_OPENAI_KEY) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Invalid key' } }));
      return;
    }
    if (req.method === 'GET' && req.url === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({ data: [{ id: 'fake-writer', name: 'Fake Writer' }] }),
      );
      return;
    }
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      if (body.model !== 'fake-writer' || body.stream !== true) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Unknown model' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      for (const content of [' Written by', ' the custom endpoint.']) {
        await setTimeout(80);
        res.write(
          'data: ' +
            JSON.stringify({ choices: [{ delta: { content } }] }) +
            '\n\n',
        );
      }
      res.end('data: [DONE]\n\n');
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) =>
    server.listen(port, '127.0.0.1', resolve),
  );
  return server;
}
