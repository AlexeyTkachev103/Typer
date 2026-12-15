import { spawn } from 'node:child_process';
import { readFile, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'smol-toml';
import { RpcClient, type RpcPort } from './rpc';
import { buildPrompt, instructionsFor } from './prompt';
import { resolveCodexExecutable } from './codexExecutable';
import {
  AppError,
  type WritingProvider,
  type ConnectionStatus,
  type ModelOption,
  type WritingRequest,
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
type ConfigValue = boolean | number | string | { [key: string]: ConfigValue };

function disabledTools(table: Record<string, unknown>) {
  const result: Record<string, ConfigValue> = {};
  for (const kind of ['mcp_servers', 'plugins']) {
    const ids = Object.keys(table[kind] ?? {});
    if (ids.length)
      result[kind] = Object.fromEntries(
        ids.map((id) => [id, { enabled: false }]),
      );
  }
  return result;
}

export function textOnlyConfig(
  inherited: Record<string, unknown> = {},
): Record<string, ConfigValue> {
  const result: Record<string, ConfigValue> = {
    model_provider: 'openai',
    web_search: 'disabled',
    sandbox_mode: 'read-only',
    approval_policy: 'never',
    project_doc_max_bytes: 0,
    personality: 'none',
    'apps._default.enabled': false,
    ...disabledTools(inherited),
  };
  for (const feature of disabledFeatures) result['features.' + feature] = false;
  const profiles = Object.fromEntries(
    Object.entries(inherited.profiles ?? {}).flatMap(([name, profile]) => {
      const tools = disabledTools(profile as Record<string, unknown>);
      return Object.keys(tools).length ? [[name, tools]] : [];
    }),
  );
  if (Object.keys(profiles).length) result.profiles = profiles;
  return result;
}

function tomlValue(value: ConfigValue): string {
  if (typeof value !== 'object') return JSON.stringify(value);
  return `{ ${Object.entries(value)
    .map(([key, child]) => `${JSON.stringify(key)} = ${tomlValue(child)}`)
    .join(', ')} }`;
}

export function codexAppServerArgs(inherited: Record<string, unknown> = {}) {
  // Codex splits dotted -c keys literally. Inline tables keep each ID intact.
  return [
    'app-server',
    '--listen',
    'stdio://',
    ...Object.entries(textOnlyConfig(inherited)).flatMap(([key, value]) => [
      '-c',
      `${key}=${tomlValue(value)}`,
    ]),
  ];
}
export async function createCodexProvider(runtimeDir: string) {
  await mkdir(runtimeDir, { recursive: true, mode: 0o700 });
  return new CodexProvider(async () => {
    const codexHome = process.env.CODEX_HOME || join(homedir(), '.codex');
    let config: Record<string, unknown> = {};
    try {
      config = parse(await readFile(join(codexHome, 'config.toml'), 'utf8'));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT')
        throw new Error('Codex configuration could not be read.');
    }
    const executable = await resolveCodexExecutable();
    const args = codexAppServerArgs(config);
    const env = { ...process.env };
    for (const key of ['OPENAI_API_KEY', 'CODEX_API_KEY', 'CODEX_ACCESS_TOKEN'])
      delete env[key];
    return new RpcClient(() =>
      spawn(executable, args, {
        cwd: runtimeDir,
        env,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      }),
    );
  }, runtimeDir);
}
const CHATGPT_LOGIN =
  'ChatGPT authentication is required. Sign in to Codex or run codex login in the same environment as Typer.';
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
    request: WritingRequest,
    signal: AbortSignal,
    onDelta: (text: string) => void,
  ): Promise<string> {
    const task = this.queue.then(() => this.run(request, signal, onDelta));
    this.queue = task.catch(() => {});
    return task;
  }
  private async run(
    request: WritingRequest,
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
      developerInstructions:
        'kind' in request
          ? 'Return wording alternatives as JSON. No tools.'
          : request.rephrase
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
