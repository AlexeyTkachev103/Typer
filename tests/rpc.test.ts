import { describe, it, expect } from 'vitest';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { RpcClient } from '../src/server/rpc';
function client() {
  return new RpcClient(
    () =>
      spawn(
        process.execPath,
        [fileURLToPath(new URL('./fixtures/fake-rpc.mjs', import.meta.url))],
        { stdio: ['pipe', 'pipe', 'pipe'] },
      ),
    1500,
  );
}
describe('JSONL transport', () => {
  it('matches replies and delivers notifications across split lines', async () => {
    const c = client();
    const events: any[] = [];
    c.on('notification', (e) => events.push(e));
    expect(await c.call('echo', { word: 'hello' })).toEqual({ word: 'hello' });
    await c.call('notify');
    expect(events[0].method).toBe('example');
    await c.close();
  });
  it('distinguishes a missing Codex executable from a login failure', async () => {
    const missing = fileURLToPath(
      new URL('./fixtures/typer-nonexistent-codex.exe', import.meta.url),
    );
    const c = new RpcClient(() =>
      spawn(missing, [], { stdio: ['pipe', 'pipe', 'pipe'] }),
    );
    try {
      await expect(c.call('initialize')).rejects.toMatchObject({
        message: expect.stringContaining('Codex was not found'),
        statusCode: 503,
      });
    } finally {
      await c.close();
    }
  });
  it('rejects timed-out calls and pending calls on process crash', async () => {
    const c = client();
    await expect(c.call('stall')).rejects.toThrow('timed out');
    await expect(c.call('crash')).rejects.toThrow('stopped');
    await c.close();
  });
  it('cancels a pending check without interrupting other RPC calls', async () => {
    const c = client();
    try {
      const check = new AbortController();
      const stalled = c.call('stall', {}, check.signal);
      const echo = c.call('echo', { word: 'hello' });
      check.abort();
      await expect(stalled).rejects.toMatchObject({ name: 'AbortError' });
      await expect(echo).resolves.toEqual({ word: 'hello' });
    } finally {
      await c.close();
    }
  });
  it('rejects server requests instead of executing them', async () => {
    const c = client();
    expect(await c.call('ask-tool')).toMatchObject({ error: { code: -32601 } });
    await c.close();
  });
});
