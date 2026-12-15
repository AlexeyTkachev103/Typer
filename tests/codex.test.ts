import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parse } from 'smol-toml';
import { it, expect, vi } from 'vitest';
import {
  CodexProvider,
  codexAppServerArgs,
  textOnlyConfig,
} from '../src/server/codex';
import { resolveCodexExecutable } from '../src/server/codexExecutable';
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
it('disables inherited tools using exact IDs and preserves profile scope', () => {
  const inherited = {
    mcp_servers: { 'top-server': { command: 'test-command' } },
    plugins: { 'sample.docs@bundled': { enabled: true } },
    profiles: {
      'writing.profile': {
        mcp_servers: { 'profile-server': { command: 'test-command' } },
      },
    },
  };
  const cfg = textOnlyConfig(inherited);
  expect(cfg['features.shell_tool']).toBe(false);
  expect(cfg['features.hooks']).toBe(false);
  expect(cfg['features.multi_agent']).toBe(false);
  expect(cfg.web_search).toBe('disabled');
  const overrides = codexAppServerArgs(inherited).filter((arg) =>
    /^(?:mcp_servers|plugins|profiles)=/.test(arg),
  );
  expect(parse(overrides.join('\n'))).toEqual({
    mcp_servers: { 'top-server': { enabled: false } },
    plugins: { 'sample.docs@bundled': { enabled: false } },
    profiles: {
      'writing.profile': {
        mcp_servers: { 'profile-server': { enabled: false } },
      },
    },
  });
});

it('uses the installed Windows desktop CLI when there is no native executable on PATH', async () => {
  const root = await mkdtemp(join(tmpdir(), 'typer-codex-location-'));
  const bin = join(root, 'bin');
  const desktop = join(root, 'installed app');
  const bundled = join(desktop, 'app', 'resources', 'codex.exe');
  const desktopInstall = vi.fn(async () => desktop);
  const options = {
    env: { PATH: bin },
    home: root,
    platform: 'win32' as const,
    desktopInstall,
  };
  try {
    const explicit = join(root, 'preferred', 'codex.exe');
    expect(
      await resolveCodexExecutable({
        ...options,
        env: { ...options.env, QUILL_CODEX_BIN: explicit },
      }),
    ).toBe(explicit);
    expect(desktopInstall).not.toHaveBeenCalled();
    await mkdir(dirname(bundled), { recursive: true });
    await writeFile(bundled, '', { mode: 0o700 });
    expect(await resolveCodexExecutable(options)).toBe(bundled);

    const native = join(bin, 'codex.exe');
    await mkdir(bin);
    await writeFile(native, '', { mode: 0o700 });
    desktopInstall.mockClear();
    expect(await resolveCodexExecutable(options)).toBe(native);
    expect(desktopInstall).not.toHaveBeenCalled();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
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
