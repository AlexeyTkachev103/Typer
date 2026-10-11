import { describe, it, expect, vi, afterEach } from 'vitest';
import { SuggestionController } from '../src/core/suggestions';
import { defaultSettings } from '../src/shared/contracts';
const snapshot = (text = 'First sentence.', cursor = text.length) => ({
  documentId: 'draft',
  revision: 1,
  text,
  cursor,
  settings: defaultSettings,
});
afterEach(() => vi.useRealTimers());
describe('suggestion lifecycle', () => {
  it('debounces typing once and never loops while idle', () => {
    vi.useFakeTimers();
    const send = vi.fn();
    const c = new SuggestionController(send, vi.fn(), vi.fn());
    c.update(snapshot());
    vi.advanceTimersByTime(899);
    expect(send).not.toHaveBeenCalled();
    c.update(snapshot('New sentence.'));
    vi.advanceTimersByTime(900);
    expect(send).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(90000);
    expect(send).toHaveBeenCalledTimes(1);
    c.dispose();
  });
  it('cancels on cursor movement and ignores old streamed results', () => {
    const send = vi.fn(),
      cancel = vi.fn();
    const c = new SuggestionController(send, cancel, vi.fn());
    c.update(snapshot(), false);
    c.request();
    const req = send.mock.calls[0][0];
    c.receive({
      type: 'delta',
      requestId: req.requestId,
      revision: 1,
      text: ' More.',
    });
    expect(c.state.text).toBe(' More.');
    c.update(snapshot('First sentence.', 2), false);
    expect(cancel).toHaveBeenCalledWith(req.requestId);
    c.receive({
      type: 'done',
      requestId: req.requestId,
      revision: 1,
      text: ' More.',
    });
    expect(c.accept()).toBeNull();
    c.dispose();
  });
  it('requires successful completion before accepting and passes rejected text for alternatives', () => {
    const send = vi.fn();
    const c = new SuggestionController(send, vi.fn(), vi.fn());
    c.update(snapshot(), false);
    c.request();
    let req = send.mock.calls[0][0];
    c.receive({
      type: 'delta',
      requestId: req.requestId,
      revision: 1,
      text: ' Next.',
    });
    expect(c.accept()).toBeNull();
    c.receive({
      type: 'done',
      requestId: req.requestId,
      revision: 1,
      text: ' Next.',
    });
    c.request(true);
    req = send.mock.calls[1][0];
    expect(req.rejected).toBe(' Next.');
    c.receive({
      type: 'done',
      requestId: req.requestId,
      revision: 1,
      text: ' Alternative.',
    });
    expect(c.accept()).toEqual({ text: ' Alternative.', cursor: 15 });
    expect(c.accept()).toBeNull();
    c.dispose();
  });
  it('does not request empty drafts without a brief and respects manual mode', () => {
    vi.useFakeTimers();
    const send = vi.fn();
    const c = new SuggestionController(send, vi.fn(), vi.fn());
    c.update(snapshot(''));
    c.request();
    vi.advanceTimersByTime(1000);
    expect(send).not.toHaveBeenCalled();
    c.update({
      ...snapshot(),
      settings: { ...defaultSettings, automatic: false },
    });
    vi.advanceTimersByTime(1000);
    expect(send).not.toHaveBeenCalled();
    c.request();
    expect(send).toHaveBeenCalledTimes(1);
    c.dispose();
  });
});

it('cancels old output when the role changes and uses the new role for alternatives', () => {
  const send = vi.fn(),
    cancel = vi.fn();
  const controller = new SuggestionController(send, cancel, vi.fn());
  controller.update(snapshot(), false);
  controller.request();
  const old = send.mock.calls[0][0];
  const rolePrompt = 'Use impersonal academic prose.';
  controller.update(
    {
      ...snapshot(),
      settings: { ...defaultSettings, rolePrompt },
    },
    false,
  );
  expect(cancel).toHaveBeenCalledWith(old.requestId);
  controller.receive({
    type: 'done',
    requestId: old.requestId,
    revision: old.revision,
    text: ' Stale.',
  });
  expect(controller.accept()).toBeNull();
  controller.request();
  const current = send.mock.calls[1][0];
  expect(current.settings.rolePrompt).toBe(rolePrompt);
  controller.receive({
    type: 'done',
    requestId: current.requestId,
    revision: current.revision,
    text: ' New prose.',
  });
  controller.request(true);
  expect(send.mock.calls[2][0]).toMatchObject({
    settings: { rolePrompt },
    rejected: ' New prose.',
  });
  controller.dispose();
});
