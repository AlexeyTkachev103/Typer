import {
  mkdir,
  readFile,
  writeFile,
  rename,
  readdir,
  unlink,
} from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  AppError,
  draftSchema,
  defaultSettings,
  updateDraftSchema,
  type Draft,
  type DraftSummary,
} from '../shared/contracts';
export class DocumentStore {
  warnings: string[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private root: string) {}
  async init() {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
  }
  private file(id: string) {
    if (!z.uuid().safeParse(id).success)
      throw new AppError('Invalid document ID.', 400);
    return join(this.root, id + '.json');
  }
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.queue.then(fn);
    this.queue = result.catch(() => {});
    return result;
  }
  private async write(d: Draft) {
    const file = this.file(d.id);
    const tmp = file + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(tmp, JSON.stringify(d), { mode: 0o600 });
      await rename(tmp, file);
    } finally {
      await unlink(tmp).catch(() => {});
    }
    return d;
  }
  async get(id: string): Promise<Draft> {
    const path = this.file(id);
    try {
      const draft = draftSchema.parse(JSON.parse(await readFile(path, 'utf8')));
      if (draft.id !== id) throw new Error('ID mismatch');
      return draft;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT')
        throw new AppError('Document not found.', 404);
      throw new AppError(
        'This draft could not be read. Its saved file has been preserved.',
        500,
      );
    }
  }
  async list(): Promise<DraftSummary[]> {
    this.warnings = [];
    const result: DraftSummary[] = [];
    for (const file of await readdir(this.root)) {
      if (!file.endsWith('.json')) continue;
      try {
        const d = await this.get(file.slice(0, -5));
        result.push({
          id: d.id,
          title: d.title,
          updatedAt: d.updatedAt,
          revision: d.revision,
        });
      } catch {
        this.warnings.push(
          'A damaged draft could not be opened; its file is preserved.',
        );
      }
    }
    return result.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  create(title = 'Untitled draft', text = '') {
    return this.serial(async () => {
      const now = new Date().toISOString();
      const d = draftSchema.parse({
        schemaVersion: 1,
        id: randomUUID(),
        revision: 0,
        title,
        text,
        settings: { ...defaultSettings },
        createdAt: now,
        updatedAt: now,
      });
      return this.write(d);
    });
  }
  update(id: string, input: unknown) {
    return this.serial(async () => {
      const value = updateDraftSchema.parse(input);
      const old = await this.get(id);
      if (value.expectedRevision !== old.revision)
        throw new AppError(
          'This draft changed in another tab. Export your edits or save a copy before reloading.',
          409,
        );
      return this.write({
        ...old,
        title: value.title,
        text: value.text,
        settings: value.settings,
        revision: old.revision + 1,
        updatedAt: new Date().toISOString(),
      });
    });
  }
  delete(id: string, expectedRevision: number) {
    return this.serial(async () => {
      const d = await this.get(id);
      if (d.revision !== expectedRevision)
        throw new AppError(
          'This draft changed in another tab. Reload it before deleting.',
          409,
        );
      await unlink(this.file(id));
    });
  }
}
