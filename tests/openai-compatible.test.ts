import { describe, it, expect } from 'vitest';
import { OpenAICompatibleProvider } from '../src/server/openaiCompatible';
import {
  REPHRASE_INSTRUCTIONS,
  WRITING_INSTRUCTIONS,
} from '../src/server/prompt';
import { providerPresets, type ProviderId } from '../src/shared/providers';
import {
  defaultSettings,
  type SuggestionRequest,
} from '../src/shared/contracts';
const key = 'sk-test-secret-0123456789';
const request: SuggestionRequest = {
  requestId: 'r1',
  documentId: 'd',
  revision: 1,
  text: 'Private draft text.',
  cursor: 19,
  settings: defaultSettings,
};
type Call = { url: string; init: RequestInit };
function sse(chunks: string[], signal?: AbortSignal | null, hang = false) {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(controller) {
        signal?.addEventListener('abort', () =>
          controller.error(signal.reason),
        );
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        if (!hang) controller.close();
      },
    }),
    { headers: { 'content-type': 'text/event-stream' } },
  );
}
const delta = (content: string, extra: object = {}) =>
  'data: ' +
  JSON.stringify({ choices: [{ delta: { content, ...extra } }] }) +
  '\n\n';
function provider(
  respond: (call: Call) => Response | Promise<Response>,
  options: {
    id?: ProviderId;
    apiKey?: string;
    model?: string;
    timeoutMs?: number;
  } = {},
) {
  const calls: Call[] = [];
  const id = options.id ?? 'openrouter';
  const p = new OpenAICompatibleProvider({
    id,
    preset: providerPresets[id],
    baseUrl: providerPresets[id].baseUrl || 'http://127.0.0.1:9/v1',
    apiKey: 'apiKey' in options ? options.apiKey : key,
    model: options.model ?? 'test/model',
    timeoutMs: options.timeoutMs,
    fetch: (async (url: string, init: RequestInit) => {
      const call = { url: String(url), init };
      calls.push(call);
      return respond(call);
    }) as typeof fetch,
  });
  return { p, calls };
}
const headers = (call: Call) => new Headers(call.init.headers);
describe('generation', () => {
  it('streams content deltas and ignores comments, reasoning and the end marker', async () => {
    const { p, calls } = provider(({ init }) =>
      sse(
        [
          ': OPENROUTER PROCESSING\n\n',
          delta('', { reasoning: 'hidden plan' }),
          delta(' The next').slice(0, 20),
          delta(' The next').slice(20) + delta(' sentence.'),
          'data: [DONE]\n\n',
          delta(' ignored'),
        ],
        init.signal,
      ),
    );
    const deltas: string[] = [];
    const text = await p.generate(request, new AbortController().signal, (d) =>
      deltas.push(d),
    );
    expect(text).toBe(' The next sentence.');
    expect(deltas).toEqual([' The next', ' sentence.']);
    expect(calls[0].url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(headers(calls[0]).get('authorization')).toBe('Bearer ' + key);
    const body = JSON.parse(String(calls[0].init.body));
    expect(body).toMatchObject({ model: 'test/model', stream: true });
    expect(body.tools).toBeUndefined();
    expect(body.messages[0]).toEqual({
      role: 'system',
      content: WRITING_INSTRUCTIONS,
    });
    expect(JSON.parse(body.messages[1].content).beforeCursor).toBe(
      'Private draft text.',
    );
  });
  it('sends rewrite instructions for a rephrase request', async () => {
    const { p, calls } = provider(({ init }) =>
      sse([delta('Private draft text, simplified.')], init.signal),
    );
    await p.generate(
      { ...request, rephrase: { mode: 'simpler', from: 0, to: 19 } },
      new AbortController().signal,
      () => {},
    );
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.messages[0].content).toBe(REPHRASE_INSTRUCTIONS);
    expect(JSON.parse(body.messages[1].content)).toMatchObject({
      task: 'rephrase',
      mode: 'simpler',
      target: 'Private draft text.',
    });
  });
  it('sends no Authorization header to a local provider without a key', async () => {
    const { p, calls } = provider(
      ({ init }) => sse([delta(' Local.'), 'data: [DONE]\n\n'], init.signal),
      { id: 'ollama', apiKey: undefined },
    );
    await p.generate(request, new AbortController().signal, () => {});
    expect(calls[0].url).toBe('http://127.0.0.1:11434/v1/chat/completions');
    expect(headers(calls[0]).has('authorization')).toBe(false);
  });
  it('hides a leading think block from reasoning models', async () => {
    const { p } = provider(({ init }) =>
      sse(
        [
          delta('<thi'),
          delta('nk>private reasoning'),
          delta('</think>\n\n Visible'),
          delta(' text.'),
        ],
        init.signal,
      ),
    );
    const deltas: string[] = [];
    expect(
      await p.generate(request, new AbortController().signal, (d) =>
        deltas.push(d),
      ),
    ).toBe(' Visible text.');
    expect(deltas.join('')).not.toContain('reasoning');
  });
  it('maps provider failures to safe messages that never contain the key', async () => {
    const cases: [number, RegExp][] = [
      [401, /rejected the API key/],
      [403, /rejected the API key/],
      [402, /credits/],
      [404, /could not find this model/],
      [429, /rate limit/],
      [503, /temporarily unavailable/],
      [400, /rejected the request: Bad model \[key\]/],
    ];
    for (const [status, message] of cases) {
      const { p } = provider(
        () =>
          new Response(
            JSON.stringify({ error: { message: 'Bad model ' + key } }),
            { status },
          ),
      );
      const error = await p
        .generate(request, new AbortController().signal, () => {})
        .catch((e) => e);
      expect(error.message).toMatch(message);
      expect(error.message).not.toContain(key);
      expect(error.message).not.toContain('Private draft');
    }
  });
  it('explains how to start a local provider that is not running', async () => {
    const { p } = provider(
      () => {
        throw new TypeError('fetch failed');
      },
      { id: 'ollama', apiKey: undefined },
    );
    await expect(
      p.generate(request, new AbortController().signal, () => {}),
    ).rejects.toThrow(
      /Ollama is not reachable at http:\/\/127\.0\.0\.1:11434.*ollama serve/,
    );
  });
  it('requires a model and a key before sending anything', async () => {
    const noModel = provider(() => sse([]), { model: '' });
    await expect(
      noModel.p.generate(request, new AbortController().signal, () => {}),
    ).rejects.toThrow(/Choose a model for OpenRouter/);
    const noKey = provider(() => sse([]), { apiKey: undefined });
    await expect(
      noKey.p.generate(request, new AbortController().signal, () => {}),
    ).rejects.toThrow(/Add your OpenRouter API key/);
    expect(noModel.calls.length + noKey.calls.length).toBe(0);
  });
  it('cancels the HTTP request when the suggestion is cancelled', async () => {
    let seen: AbortSignal | undefined;
    const { p } = provider(({ init }) => {
      seen = init.signal!;
      return sse([delta(' Partial')], init.signal, true);
    });
    const controller = new AbortController();
    const pending = p.generate(request, controller.signal, () =>
      controller.abort(),
    );
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(seen?.aborted).toBe(true);
  });
  it('times out a stalled stream', async () => {
    const { p } = provider(
      ({ init }) => sse([delta(' Slow')], init.signal, true),
      { timeoutMs: 50 },
    );
    await expect(
      p.generate(request, new AbortController().signal, () => {}),
    ).rejects.toThrow(/OpenRouter timed out/);
  });
  it('stops overly long suggestions', async () => {
    const { p } = provider(({ init }) =>
      sse([delta('x'.repeat(7000)), delta('y'.repeat(7000))], init.signal),
    );
    await expect(
      p.generate(request, new AbortController().signal, () => {}),
    ).rejects.toThrow(/too long/);
  });
});
describe('status', () => {
  it('lists models and verifies the OpenRouter key', async () => {
    const { p, calls } = provider(({ url }) =>
      url.endsWith('/key')
        ? Response.json({ data: { label: 'quill' } })
        : Response.json({
            data: [
              { id: 'anthropic/claude', name: 'Claude' },
              { id: 'meta/llama' },
            ],
          }),
    );
    const status = await p.status();
    expect(status).toMatchObject({
      connected: true,
      message: 'Connected to OpenRouter',
    });
    expect(status.models.map((m) => [m.id, m.name])).toEqual([
      ['anthropic/claude', 'Claude'],
      ['meta/llama', 'meta/llama'],
    ]);
    expect(calls.map((c) => c.url)).toEqual([
      'https://openrouter.ai/api/v1/key',
      'https://openrouter.ai/api/v1/models',
    ]);
  });
  it('filters non-chat OpenAI models', async () => {
    const { p } = provider(
      () =>
        Response.json({
          data: [
            { id: 'gpt-5' },
            { id: 'text-embedding-3-small' },
            { id: 'whisper-1' },
            { id: 'dall-e-3' },
            { id: 'tts-1' },
            { id: 'omni-moderation-latest' },
          ],
        }),
      { id: 'openai' },
    );
    expect((await p.status()).models.map((m) => m.id)).toEqual(['gpt-5']);
  });
  it('uses the native key header for the Anthropic model list', async () => {
    const { p, calls } = provider(
      () =>
        Response.json({ data: [{ id: 'claude-x', display_name: 'Claude X' }] }),
      { id: 'anthropic' },
    );
    expect((await p.status()).models[0].name).toBe('Claude X');
    expect(headers(calls[0]).get('x-api-key')).toBe(key);
    expect(headers(calls[0]).has('authorization')).toBe(false);
  });
  it('lists local Ollama models with their exact tags and no key', async () => {
    const { p, calls } = provider(
      () => Response.json({ data: [{ id: 'qwen3:8b' }, { id: 'gemma3:4b' }] }),
      { id: 'ollama', apiKey: undefined },
    );
    expect(await p.status()).toMatchObject({
      connected: true,
      models: [{ id: 'qwen3:8b' }, { id: 'gemma3:4b' }],
    });
    expect(calls[0].url).toBe('http://127.0.0.1:11434/v1/models');
    expect(headers(calls[0]).has('authorization')).toBe(false);
  });
  it('distinguishes an empty Ollama list from a bad endpoint', async () => {
    const options = { id: 'ollama', apiKey: undefined } as const;
    const empty = provider(() => Response.json({ data: [] }), options);
    expect(await empty.p.status()).toMatchObject({
      connected: true,
      models: [],
      message: expect.stringMatching(/Pull a model/),
    });
    const missing = provider(
      () => new Response('{}', { status: 404 }),
      options,
    );
    expect(await missing.p.status()).toMatchObject({
      connected: false,
      models: [],
      message: expect.stringMatching(/ends in \/v1/),
    });
    const malformed = provider(() => Response.json({}), options);
    expect(await malformed.p.status()).toMatchObject({
      connected: false,
      models: [],
      message: expect.stringMatching(/unexpected model list/),
    });
  });
  it('reaches Ollama Cloud with a bearer key and lists its cloud models', async () => {
    const { p, calls } = provider(
      ({ url, init }) =>
        url.endsWith('/models')
          ? Response.json({
              object: 'list',
              data: [{ id: 'glm-5.2', object: 'model', owned_by: 'ollama' }],
            })
          : sse([delta(' Cloud text.'), 'data: [DONE]\n\n'], init.signal),
      { id: 'ollamacloud', model: 'glm-5.2' },
    );
    expect(await p.status()).toMatchObject({
      connected: true,
      models: [{ id: 'glm-5.2', name: 'glm-5.2' }],
      // The cloud model list is public, so it cannot prove the key works.
      message: expect.stringMatching(
        /key is checked with the first suggestion/,
      ),
    });
    expect(
      await p.generate(request, new AbortController().signal, () => {}),
    ).toBe(' Cloud text.');
    expect(calls.map((c) => c.url)).toEqual([
      'https://ollama.com/v1/models',
      'https://ollama.com/v1/chat/completions',
    ]);
    expect(headers(calls[1]).get('authorization')).toBe('Bearer ' + key);
    const noKey = provider(() => sse([]), {
      id: 'ollamacloud',
      apiKey: undefined,
    });
    await expect(
      noKey.p.generate(request, new AbortController().signal, () => {}),
    ).rejects.toThrow(/Add your Ollama Cloud API key/);
  });
  it('reports a rejected key and a missing model list', async () => {
    const rejected = provider(() => new Response('{}', { status: 401 }), {
      id: 'groq',
    });
    expect(await rejected.p.status()).toMatchObject({
      connected: false,
      models: [],
    });
    const noList = provider(() => new Response('{}', { status: 404 }), {
      id: 'custom',
    });
    expect(await noList.p.status()).toMatchObject({
      connected: true,
      models: [],
      message: expect.stringMatching(/type a model ID/),
    });
  });
});
