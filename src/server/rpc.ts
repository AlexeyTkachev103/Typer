import { EventEmitter } from 'node:events';
import { type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { AppError } from '../shared/contracts';
export interface RpcPort extends EventEmitter {
  call(method: string, params?: unknown, signal?: AbortSignal): Promise<any>;
  notify(method: string, params?: unknown): void;
  close(): Promise<void>;
}
export class RpcClient extends EventEmitter implements RpcPort {
  private child: ChildProcessWithoutNullStreams;
  private nextId = 0;
  private stopped = false;
  private pending = new Map<
    number,
    {
      resolve: (v: any) => void;
      reject: (e: Error) => void;
      cleanup: () => void;
    }
  >();
  constructor(
    factory: () => ChildProcessWithoutNullStreams,
    private timeoutMs = 20000,
  ) {
    super();
    this.child = factory();
    const lines = createInterface({ input: this.child.stdout });
    lines.on('line', (line) => {
      let message: any;
      try {
        message = JSON.parse(line);
      } catch {
        this.fail(new Error('Codex returned an invalid protocol message.'));
        return;
      }
      if (message.method && message.id !== undefined) {
        this.write({
          id: message.id,
          error: {
            code: -32601,
            message: 'Typer does not execute tool or approval requests.',
          },
        });
        this.emit('blockedRequest', message.method);
        return;
      }
      if (message.id !== undefined) {
        const p = this.pending.get(message.id);
        if (!p) return;
        p.cleanup();
        this.pending.delete(message.id);
        if (message.error)
          p.reject(new Error(message.error.message || 'Codex request failed.'));
        else p.resolve(message.result);
      } else if (message.method) this.emit('notification', message);
    });
    // Never forward stderr: diagnostics can contain private local paths or document content.
    this.child.stderr.resume();
    this.child.on('error', (error: NodeJS.ErrnoException) =>
      this.fail(
        new AppError(
          error.code === 'ENOENT'
            ? 'Codex was not found. Install Codex or set QUILL_CODEX_BIN to its executable, then restart Typer.'
            : 'Codex could not start. Check the Codex installation or QUILL_CODEX_BIN.',
          503,
        ),
      ),
    );
    this.child.on('exit', () =>
      this.fail(
        new Error('Codex stopped. Request another suggestion to reconnect.'),
      ),
    );
    this.child.stdin.on('error', () =>
      this.fail(new Error('Codex connection stopped.')),
    );
  }
  private write(value: unknown) {
    if (!this.stopped) this.child.stdin.write(JSON.stringify(value) + '\n');
  }
  call(
    method: string,
    params: unknown = {},
    signal?: AbortSignal,
  ): Promise<any> {
    if (this.stopped)
      return Promise.reject(new Error('Codex connection stopped.'));
    if (signal?.aborted) return Promise.reject(signal.reason);
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
      };
      const stop = (error: unknown) => {
        cleanup();
        this.pending.delete(id);
        reject(error);
      };
      const abort = () => stop(signal?.reason);
      const timer = setTimeout(
        () => stop(new Error('Codex request timed out.')),
        this.timeoutMs,
      );
      this.pending.set(id, { resolve, reject, cleanup });
      signal?.addEventListener('abort', abort, { once: true });
      this.write({ id, method, params });
    });
  }
  notify(method: string, params: unknown = {}) {
    this.write({ method, params });
  }
  private fail(error: Error) {
    if (this.stopped) return;
    this.stopped = true;
    for (const p of this.pending.values()) {
      p.cleanup();
      p.reject(error);
    }
    this.pending.clear();
    this.emit('failure', error);
  }
  async close() {
    this.fail(new Error('Codex connection stopped.'));
    if (this.child.pid === undefined || this.child.exitCode !== null) return;
    this.child.stdin.end();
    this.child.kill('SIGTERM');
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.child.kill('SIGKILL');
        resolve();
      }, 1000);
      this.child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}
