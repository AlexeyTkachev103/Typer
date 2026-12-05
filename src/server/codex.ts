import { spawn } from 'node:child_process';
import { readFile, mkdir, access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'smol-toml';
import { RpcClient, type RpcPort } from './rpc';
import { buildPrompt, instructionsFor } from './prompt';
import {
  AppError,
  type WritingProvider,
  type ConnectionStatus,
  type ModelOption,
  type SuggestionRequest,
} from '../shared/contracts';
const disabledFeatures = [
  'shell_tool',
  'unified_exec',
  'shell_snapshot',
  'apps',
  'plugins',
  'hooks',
  'multi_agent',
  'multi_agent_v2',
  'browser_use',
  'browser_use_external',
  'computer_use',
  'in_app_browser',
  'image_generation',
  'view_image',
  'code_mode',
  'code_mode_host',
  'code_mode_only',
  'workspace_dependencies',
  'skill_search',
  'skill_mcp_dependency_install',
  'memories',
  'goals',
  'tool_suggest',
];
export function textOnlyConfig(
  inherited: Record<string, any> = {},
): Record<string, unknown> {
  const result: Record<string, unknown> = {
    model_provider: 'openai',
    web_search: 'disabled',
    sandbox_mode: 'read-only',
    approval_policy: 'never',
    project_doc_max_bytes: 0,
    personality: 'none',
    'apps._default.enabled': false,
  };
  for (const feature of disabledFeatures) result['features.' + feature] = false;
  const tables = [
    inherited,
    ...Object.values(inherited.profiles ?? {}),
  ] as Record<string, any>[];
  for (const table of tables) {
    for (const id of Object.keys(table.mcp_servers ?? {}))
      result['mcp_servers.' + JSON.stringify(id) + '.enabled'] = false;
    for (const id of Object.keys(table.plugins ?? {}))
      result['plugins.' + JSON.stringify(id) + '.enabled'] = false;
  }
  // Simple names also support direct programmatic assertions and config overlays.
  for (const id of Object.keys(inherited.mcp_servers ?? {}))
    if (/^[\w-]+$/.test(id)) result['mcp_servers.' + id + '.enabled'] = false;
  for (const id of Object.keys(inherited.plugins ?? {}))
    if (/^[\w-]+$/.test(id)) result['plugins.' + id + '.enabled'] = false;
  return result;
}
export async function resolveCodexExecutable() {
  if (process.env.QUILL_CODEX_BIN) return process.env.QUILL_CODEX_BIN;
  const local = join(homedir(), '.local', 'bin', 'codex');
  try {
    await access(local, constants.X_OK);
    return local;
  } catch {
    return 'codex';
  }
}
export async function createCodexProvider(runtimeDir: string) {
  await mkdir(runtimeDir, { recursive: true, mode: 0o700 });
  return new CodexProvider(async () => {
    const codexHome = process.env.CODEX_HOME || join(homedir(), '.codex');
    let config: Record<string, any> = {};
    try {
      config = parse(await readFile(join(codexHome, 'config.toml'), 'utf8'));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT')
        throw new Error('Codex configuration could not be read.');
    }
    const executable = await resolveCodexExecutable();
    const args = ['app-server', '--listen', 'stdio://'];
    for (const [key, value] of Object.entries(textOnlyConfig(config)))
      args.push('-c', key + '=' + JSON.stringify(value));
    const env = { ...process.env };
    for (const key of ['OPENAI_API_KEY', 'CODEX_API_KEY', 'CODEX_ACCESS_TOKEN'])
      delete env[key];
    return new RpcClient(() =>
      spawn(executable, args, {
        cwd: runtimeDir,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
      }),
    );
  }, runtimeDir);
}
const CHATGPT_LOGIN =
  'ChatGPT authentication is required. Run codex login in WSL, then reconnect.';
const SUGGESTION_FAILED =
  'Codex could not complete this suggestion. Your draft is safe; try again.';

async function waitForConnection<T>(pending: Promise<T>, signal: AbortSignal) {
  let abort!: () => void;
  const deadline = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  });
  try {
    return await Promise.race([pending, deadline]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

export function publicError(error: unknown): string {
  // AppError messages are already safe and provider-specific.
  if (error instanceof AppError) return error.message;
  const m = error instanceof Error ? error.message : '';
  if (/usage|rate.?limit|quota|credits/i.test(m))
    return 'Your Codex usage limit has been reached. Check your ChatGPT plan and try again after it resets.';
  if (/auth|login|sign in|unauthoriz|token/i.test(m)) return CHATGPT_LOGIN;
  if (/timed out/i.test(m))
    return 'Codex timed out. Your draft is safe; try another suggestion.';
  return SUGGESTION_FAILED;
}
export class CodexProvider implements WritingProvider {
  private rpc?: RpcPort;
  private initialization?: Promise<RpcPort>;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(
    private factory: () => RpcPort | Promise<RpcPort>,
    private cwd: string,
    private generationTimeout = 60000,
    private statusTimeout = 10000,
  ) {}
  private ready(): Promise<RpcPort> {
    if (!this.initialization)
      this.initialization = (async () => {
        const rpc = await this.factory();
        this.rpc = rpc;
        rpc.once('failure', () => {
          if (this.rpc === rpc) {
            this.rpc = undefined;
            this.initialization = undefined;
          }
        });
        try {
          await rpc.call('initialize', {
            clientInfo: { name: 'typer', title: 'Typer', version: '0.1.0' },
            capabilities: { experimentalApi: true },
          });
          rpc.notify('initialized');
          return rpc;
        } catch (e) {
          this.initialization = undefined;
          this.rpc = undefined;
          await rpc.close();
          throw e;
        }
      })();
    return this.initialization;
  }
  private async account(rpc: RpcPort, signal?: AbortSignal) {
    const { account } = await rpc.call(
      'account/read',
      { refreshToken: false },
      signal,
    );
    if (account?.type !== 'chatgpt') throw new AppError(CHATGPT_LOGIN, 401);
    return account;
  }
  private async models(
    rpc: RpcPort,
    signal?: AbortSignal,
  ): Promise<ModelOption[]> {
    const result: ModelOption[] = [];
    let cursor: string | null = null;
    do {
      const page = await rpc.call(
        'model/list',
        { cursor, includeHidden: false },
        signal,
      );
      for (const m of page.data ?? [])
        result.push({
          id: m.model ?? m.id,
          name: m.displayName ?? m.model ?? m.id,
          isDefault: !!m.isDefault,
          efforts: (m.supportedReasoningEfforts ?? []).map(
            (e: any) => e.reasoningEffort,
          ),
        });
      cursor = page.nextCursor ?? null;
    } while (cursor);
    return result;
  }
  async status(): Promise<ConnectionStatus> {
    const signal = AbortSignal.timeout(this.statusTimeout);
    try {
      // Startup is shared with generation, so bound the wait without stopping it.
      const rpc = await waitForConnection(this.ready(), signal);
      const account = await this.account(rpc, signal);
      const models = await this.models(rpc, signal);
      const limits = await rpc
        .call(
          'account/rateLimits/read',
          {},
          AbortSignal.any([signal, AbortSignal.timeout(2000)]),
        )
        .catch(() => null);
      // The quota request can invalidate a cached login even when the model list worked.
      await this.account(rpc, signal);
      return {
        connected: true,
        message: 'Connected through ChatGPT',
        plan: account.planType,
        models,
        limits,
      };
    } catch (e) {
      if (signal.aborted)
        return {
          connected: false,
          message:
            'Codex did not respond in time. Try checking the connection again.',
          models: [],
        };
      await this.close();
      const message = publicError(e);
      const loginRequired = message === CHATGPT_LOGIN;
      return {
        connected: false,
        loginRequired,
        message: loginRequired
          ? 'Sign in to ChatGPT to connect Codex.'
          : message === SUGGESTION_FAILED
            ? 'Could not check the Codex connection. Try again.'
            : message,
        models: [],
      };
    }
  }
  generate(
    request: SuggestionRequest,
    signal: AbortSignal,
    onDelta: (text: string) => void,
  ): Promise<string> {
    const task = this.queue.then(() => this.run(request, signal, onDelta));
    this.queue = task.catch(() => {});
    return task;
  }
  private async run(
    request: SuggestionRequest,
    signal: AbortSignal,
    onDelta: (text: string) => void,
  ) {
    signal.throwIfAborted();
    const rpc = await this.ready();
    await this.account(rpc);
    signal.throwIfAborted();
    const models = await this.models(rpc);
    const model = request.settings.model
      ? models.find((m) => m.id === request.settings.model)
      : (models.find((m) => m.isDefault) ?? models[0]);
    if (!model)
      throw new AppError(
        'The selected model is unavailable. Choose a model in Writing settings.',
        400,
      );
    const started = await rpc.call('thread/start', {
      model: model.id,
      modelProvider: 'openai',
      cwd: this.cwd,
      ephemeral: true,
      sandbox: 'read-only',
      approvalPolicy: 'never',
      personality: 'none',
      baseInstructions: instructionsFor(request),
      developerInstructions: request.rephrase
        ? 'Rewrite the target passage directly. No tools.'
        : 'Continue the supplied text directly. No tools.',
      config: textOnlyConfig(),
      dynamicTools: [],
      environments: [],
      selectedCapabilityRoots: [],
    });
    const threadId = started.thread.id;
    try {
      signal.throwIfAborted();
      return await new Promise<string>((resolve, reject) => {
        let turnId: string | undefined;
        let text = '';
        let done = false;
        let stopReason: Error | undefined;
        let stopTimer: ReturnType<typeof setTimeout> | undefined;
        const cleanup = () => {
          clearTimeout(timer);
          clearTimeout(stopTimer);
          signal.removeEventListener('abort', aborted);
          rpc.off('notification', event);
          rpc.off('failure', failure);
          rpc.off('blockedRequest', blocked);
        };
        const finish = (error?: Error) => {
          if (done) return;
          done = true;
          cleanup();
          if (error) reject(error);
          else resolve(text);
        };
        const interrupt = () => {
          if (turnId)
            void rpc
              .call('turn/interrupt', { threadId, turnId })
              .catch(() => {});
          if (!stopTimer)
            stopTimer = setTimeout(() => {
              finish(stopReason ?? new Error('Codex cancellation failed.'));
              void rpc.close();
            }, 1500);
        };
        const stop = (reason: Error) => {
          if (done || stopReason) return;
          stopReason = reason;
          interrupt();
        };
        const aborted = () =>
          stop(new DOMException('Suggestion cancelled.', 'AbortError'));
        const failure = (e: Error) => finish(e);
        const blocked = () =>
          stop(
            new AppError(
              'Codex attempted an unsupported tool action. Please try another suggestion.',
            ),
          );
        const event = (m: any) => {
          const p = m.params;
          if (!p || p.threadId !== threadId || done) return;
          if (m.method === 'turn/started') {
            turnId = p.turn.id;
            if (stopReason) interrupt();
          }
          if (
            m.method === 'item/started' &&
            !['agentMessage', 'userMessage', 'reasoning'].includes(p.item?.type)
          ) {
            blocked();
            return;
          }
          if (m.method === 'item/agentMessage/delta' && !stopReason) {
            if (text.length + p.delta.length > 12000) {
              stop(
                new AppError('The suggestion was too long. Please try again.'),
              );
              return;
            }
            text += p.delta;
            onDelta(p.delta);
          }
          if (m.method === 'turn/completed') {
            if (stopReason) {
              finish(stopReason);
              return;
            }
            if (p.turn.status === 'completed') finish();
            else
              finish(
                new Error(p.turn.error?.message ?? 'Suggestion interrupted.'),
              );
          }
        };
        const timer = setTimeout(
          () => stop(new Error('Codex generation timed out.')),
          this.generationTimeout,
        );
        rpc.on('notification', event);
        rpc.on('failure', failure);
        rpc.on('blockedRequest', blocked);
        signal.addEventListener('abort', aborted, { once: true });
        void rpc
          .call('turn/start', {
            threadId,
            input: [{ type: 'text', text: buildPrompt(request) }],
            effort: model.efforts.includes('low') ? 'low' : undefined,
          })
          .then((result) => {
            turnId = result.turn.id;
            if (signal.aborted && !stopReason) aborted();
            if (stopReason) interrupt();
          })
          .catch(finish);
      });
    } finally {
      await rpc.call('thread/unsubscribe', { threadId }).catch(() => {});
    }
  }
  async close() {
    const rpc = this.rpc;
    this.rpc = undefined;
    this.initialization = undefined;
    if (rpc) await rpc.close();
  }
}
