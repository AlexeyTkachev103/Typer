import { EventEmitter } from 'node:events';
import { it, expect, vi } from 'vitest';
import {
  CodexProvider,
  textOnlyConfig,
  resolveCodexExecutable,
} from '../src/server/codex';
import { defaultSettings } from '../src/shared/contracts';
import { REPHRASE_INSTRUCTIONS } from '../src/server/prompt';
class FakeRpc extends EventEmitter {
  calls: { method: string; params: any }[] = [];
  mode = 'success';
  closed = false;
  async call(
    method: string,
    params: any = {},
    signal?: AbortSignal,
  ): Promise<any> {
    this.calls.push({ method, params });
    if (
      (method === 'model/list' && this.mode === 'stall-models') ||
      (method === 'account/rateLimits/read' && this.mode === 'stall-limits')
    )
      return new Promise((_, reject) => {
        if (signal?.aborted) reject(signal.reason);
        else
          signal?.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          });
      });
    if (method === 'account/rateLimits/read' && this.mode === 'invalidate')
      this.mode = 'auth';
    if (method === 'account/read')
      return {
        account: {
          type: this.mode === 'auth' ? 'apiKey' : 'chatgpt',
          planType: 'plus',
        },
      };
    if (method === 'model/list')
      return {
        data: [
          {
            id: 'test',
            model: 'test',
            displayName: 'Test',
            isDefault: true,
            supportedReasoningEfforts: [{ reasoningEffort: 'low' }],
          },
        ],
      };
    if (method === 'thread/start') return { thread: { id: 'thread' } };
    if (method === 'turn/start') {
      if (this.mode !== 'stall')
        setTimeout(() => {
          if (this.mode === 'crash') {
            this.emit('failure', new Error('stopped'));
            return;
          }
          this.emit('notification', {
            method: 'item/agentMessage/delta',
            params: {
              threadId: 'thread',
              turnId: 'turn',
              delta: ' Continuation.',
            },
          });
          this.emit('notification', {
            method: 'turn/completed',
            params: {
              threadId: 'thread',
              turn: {
                id: 'turn',
                status: this.mode === 'limit' ? 'failed' : 'completed',
                error: { message: 'Usage limit reached' },
              },
            },
          });
        }, 5);
      return { turn: { id: 'turn' } };
    }
    if (method === 'turn/interrupt')
      setTimeout(
        () =>
          this.emit('notification', {
            method: 'turn/completed',
            params: {
              threadId: 'thread',
              turn: { id: 'turn', status: 'interrupted' },
            },
          }),
        0,
      );
    return {};
  }
  notify() {}
  async close() {
    this.closed = true;
  }
}
const request = {
  requestId: 'r',
  documentId: 'd',
  revision: 0,
  text: 'Draft.',
  cursor: 6,
  settings: defaultSettings,
};
function setup(mode = 'success', timeout = 300, statusTimeout?: number) {
  const rpc = new FakeRpc();
  rpc.mode = mode;
  return {
    rpc,
    provider: new CodexProvider(
      () => rpc as any,
      '/tmp',
      timeout,
      statusTimeout,
    ),
  };
}
it('uses ChatGPT, fresh ephemeral read-only contexts and low effort', async () => {
  const { rpc, provider } = setup();
  const delta = vi.fn();
  expect(
    await provider.generate(request, new AbortController().signal, delta),
  ).toBe(' Continuation.');
  expect(delta).toHaveBeenCalledWith(' Continuation.');
  expect(
    rpc.calls.find((x) => x.method === 'thread/start')?.params,
  ).toMatchObject({
    ephemeral: true,
    sandbox: 'read-only',
    approvalPolicy: 'never',
    modelProvider: 'openai',
  });
  expect(rpc.calls.find((x) => x.method === 'turn/start')?.params.effort).toBe(
    'low',
  );
  await provider.close();
});
it('uses rewrite instructions and the target passage for a rephrase', async () => {
  const { rpc, provider } = setup();
  await provider.generate(
    { ...request, rephrase: { mode: 'formal', from: 0, to: 6 } },
    new AbortController().signal,
    () => {},
  );
  const thread = rpc.calls.find((x) => x.method === 'thread/start')?.params;
  expect(thread.baseInstructions).toBe(REPHRASE_INSTRUCTIONS);
  expect(thread.developerInstructions).toMatch(/Rewrite the target passage/);
  const input = rpc.calls.find((x) => x.method === 'turn/start')?.params
    .input[0].text;
  expect(JSON.parse(input)).toMatchObject({
    task: 'rephrase',
    mode: 'formal',
    target: 'Draft.',
  });
  await provider.close();
});
it('never generates with API-key authentication', async () => {
  const { rpc, provider } = setup('auth');
  await expect(
    provider.generate(request, new AbortController().signal, () => {}),
  ).rejects.toThrow('ChatGPT');
  expect(rpc.calls.some((x) => x.method === 'turn/start')).toBe(false);
  await provider.close();
});
it('reports limits and process failure, never completing a failed suggestion', async () => {
  for (const mode of ['limit', 'crash']) {
    const { provider } = setup(mode);
    await expect(
      provider.generate(request, new AbortController().signal, () => {}),
    ).rejects.toThrow();
    await provider.close();
  }
});
it('interrupts cancelled requests and times out stalled requests', async () => {
  const { rpc, provider } = setup('stall', 30);
  await expect(
    provider.generate(request, new AbortController().signal, () => {}),
  ).rejects.toThrow('timed out');
  expect(rpc.calls.some((x) => x.method === 'turn/interrupt')).toBe(true);
  await provider.close();
  const x = setup('stall');
  const ac = new AbortController();
  const p = x.provider.generate(request, ac.signal, () => {});
  setTimeout(() => ac.abort(), 10);
  await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  await x.provider.close();
});
it('disables inherited tools without modifying global configuration', () => {
  const cfg = textOnlyConfig({
    mcp_servers: { private: { command: 'secret' } },
    plugins: { sample: { enabled: true } },
  });
  expect(cfg['mcp_servers.private.enabled']).toBe(false);
  expect(cfg['features.shell_tool']).toBe(false);
  expect(cfg['features.hooks']).toBe(false);
  expect(cfg['features.multi_agent']).toBe(false);
  expect(cfg.web_search).toBe('disabled');
  expect(cfg['plugins.sample.enabled']).toBe(false);
});

it('resolves a native WSL Codex executable outside the inherited PATH', async () => {
  expect(await resolveCodexExecutable()).toContain('codex');
});

it('reports invalidated credentials and resets the process for a fresh login', async () => {
  const { rpc, provider } = setup('invalidate');
  expect(await provider.status()).toMatchObject({
    connected: false,
    loginRequired: true,
  });
  expect(rpc.closed).toBe(true);
  await provider.close();
});

it('times out a stalled connection check and can retry without closing Codex', async () => {
  const { rpc, provider } = setup('stall-models', 300, 75);
  expect(await provider.status()).toMatchObject({
    connected: false,
    message: expect.stringMatching(/did not respond in time/),
  });
  expect(rpc.closed).toBe(false);
  rpc.mode = 'success';
  expect(await provider.status()).toMatchObject({ connected: true });
  await provider.close();
});

it('does not require a response from the optional quota lookup', async () => {
  const { provider } = setup('stall-limits');
  expect(await provider.status()).toMatchObject({
    connected: true,
    limits: null,
  });
  await provider.close();
});

it('sends the custom role to Codex with every fresh continuation', async () => {
  const { rpc, provider } = setup();
  const rolePrompt =
    'Act as an academic editor. Use plain text and impersonal prose.';
  await provider.generate(
    { ...request, settings: { ...defaultSettings, rolePrompt } },
    new AbortController().signal,
    () => {},
  );
  const turn = rpc.calls.find((call) => call.method === 'turn/start');
  expect(JSON.parse(turn?.params.input[0].text).rolePrompt).toBe(rolePrompt);
  await provider.close();
});
