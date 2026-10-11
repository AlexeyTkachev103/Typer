import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { DocumentStore } from '../src/server/store';
let root: string;
let store: DocumentStore;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'quill-test-'));
  store = new DocumentStore(root);
  await store.init();
});
afterEach(() => rm(root, { recursive: true, force: true }));
describe('draft persistence', () => {
  it('creates, updates, reopens, renames and deletes a versioned draft', async () => {
    const d = await store.create('Notes', 'Text');
    expect(d.revision).toBe(0);
    const saved = await store.update(d.id, {
      ...d,
      title: 'Renamed',
      text: 'New text',
      expectedRevision: 0,
    });
    expect(saved.revision).toBe(1);
    expect((await new DocumentStore(root).get(d.id)).text).toBe('New text');
    expect((await store.list())[0].title).toBe('Renamed');
    await store.delete(d.id, 1);
    expect(await store.list()).toEqual([]);
  });
  it('rejects stale and simultaneous updates instead of losing edits', async () => {
    const d = await store.create();
    const result = await Promise.allSettled([
      store.update(d.id, { ...d, text: 'A', expectedRevision: 0 }),
      store.update(d.id, { ...d, text: 'B', expectedRevision: 0 }),
    ]);
    expect(result.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    await expect(store.delete(d.id, 0)).rejects.toMatchObject({
      statusCode: 409,
    });
  });
  it('rejects traversal and reports a damaged draft without hiding healthy drafts', async () => {
    await expect(store.get('../outside')).rejects.toMatchObject({
      statusCode: 400,
    });
    const good = await store.create();
    await writeFile(join(root, 'bad.json'), '{');
    expect((await store.list()).map((d) => d.id)).toContain(good.id);
    expect(store.warnings).toHaveLength(1);
  });
});

it('loads old drafts and saves role prompts without changing the draft text', async () => {
  const original = await store.create('Existing draft', 'Original text');
  const legacy = JSON.parse(JSON.stringify(original));
  delete legacy.settings.rolePrompt;
  await writeFile(join(root, original.id + '.json'), JSON.stringify(legacy));
  const reopened = await store.get(original.id);
  expect(reopened.settings.rolePrompt).toBe('');
  const rolePrompt =
    'Профессиональный академический редактор.\nНе использовать «мы».';
  await store.update(original.id, {
    ...reopened,
    settings: { ...reopened.settings, rolePrompt },
    expectedRevision: reopened.revision,
  });
  const saved = await new DocumentStore(root).get(original.id);
  expect(saved.settings.rolePrompt).toBe(rolePrompt);
  expect(saved.text).toBe(original.text);
  expect((await store.create()).settings.rolePrompt).toBe('');
});
