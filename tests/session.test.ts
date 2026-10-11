import { it, expect, vi } from 'vitest';
import { DraftSession } from '../src/core/session';
import { defaultSettings, type Draft } from '../src/shared/contracts';
const draft: Draft = {
  schemaVersion: 1,
  id: '5b8ffca0-b8f4-4c32-90d1-a2b0dbb380c3',
  title: 'Title',
  text: 'Old',
  settings: defaultSettings,
  revision: 0,
  createdAt: '',
  updatedAt: '',
};
function session(save: any) {
  const values = new Map<string, string>();
  const recovery = {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => {
      values.set(k, v);
    },
    removeItem: (k: string) => {
      values.delete(k);
    },
  };
  return { s: new DraftSession(save, recovery), recovery };
}
it('preserves edits made during a save and uses the new revision for the next save', async () => {
  let resolve!: (d: Draft) => void;
  const save = vi
    .fn()
    .mockImplementationOnce(() => new Promise((r) => (resolve = r)))
    .mockImplementation(async (d: Draft) => ({
      ...d,
      revision: d.revision + 1,
    }));
  const { s } = session(save);
  s.open(draft);
  s.edit({ text: 'First' });
  const flush = s.flush();
  s.edit({ text: 'Second' });
  resolve({ ...draft, text: 'First', revision: 1 });
  expect(await flush).toBe(true);
  expect(s.state.draft?.text).toBe('Second');
  expect(s.state.draft?.revision).toBe(2);
  expect(save.mock.calls[1][0].revision).toBe(1);
  s.dispose();
});
it('preserves local text on a conflict and restores unsaved recovery data', async () => {
  const { s, recovery } = session(async () => {
    throw new Error('Changed in another tab.');
  });
  s.open(draft);
  s.edit({ text: 'Unsaved' });
  expect(await s.flush()).toBe(false);
  expect(s.state.draft?.text).toBe('Unsaved');
  const next = new DraftSession(
    async (d: Draft) => ({ ...d, revision: 1 }),
    recovery,
  );
  next.open(draft);
  expect(next.state.draft?.text).toBe('Unsaved');
  s.dispose();
  next.dispose();
});
