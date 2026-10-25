import { mkdir, readFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { writeJsonAtomic } from './atomic';
import { AppError } from '../shared/contracts';
import {
  isLoopbackHost,
  providerIdSchema,
  providerIds,
  providerPresets,
  providerUpdateSchema,
  type ProviderId,
  type ProviderPreset,
  type ProvidersState,
} from '../shared/providers';
const storedProviderSchema = z.object({
  baseUrl: z.string().optional(),
  apiKey: z.string().optional(),
  model: z.string().default(''),
});
const storedSchema = z.object({
  schemaVersion: z.literal(1),
  active: providerIdSchema,
  providers: z.partialRecord(providerIdSchema, storedProviderSchema),
});
type Stored = z.infer<typeof storedSchema>;
type StoredProvider = z.infer<typeof storedProviderSchema>;
export type ActiveProvider = {
  id: ProviderId;
  preset: ProviderPreset;
  baseUrl: string;
  apiKey?: string;
  model: string;
};
const defaults = (): Stored => ({
  schemaVersion: 1,
  active: 'codex',
  providers: {},
});
/** Global provider choice and credentials. Keys never leave this class except to the active adapter. */
export class ProviderConfigStore {
  private state = defaults();
  private warning?: string;
  private loading?: Promise<void>;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private dir: string) {}
  private get file() {
    return join(this.dir, 'providers.json');
  }
  private load() {
    this.loading ??= (async () => {
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      let raw: string;
      try {
        raw = await readFile(this.file, 'utf8');
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw new AppError('Model provider settings could not be read.', 500);
      }
      try {
        this.state = storedSchema.parse(JSON.parse(raw));
      } catch {
        await rename(this.file, this.file + '.corrupt-' + Date.now());
        this.warning =
          'Saved model provider settings could not be read. The file was preserved; Codex is selected.';
      }
    })().catch((e) => {
      this.loading = undefined;
      throw e;
    });
    return this.loading;
  }
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.queue.then(fn);
    this.queue = result.catch(() => {});
    return result;
  }
  private resolve(id: ProviderId): ActiveProvider {
    const preset = providerPresets[id];
    const stored: StoredProvider = this.state.providers[id] ?? { model: '' };
    return {
      id,
      preset,
      baseUrl: stored.baseUrl || preset.baseUrl,
      apiKey: stored.apiKey || undefined,
      model: stored.model,
    };
  }
  async active(): Promise<ActiveProvider> {
    await this.load();
    return this.resolve(this.state.active);
  }
  async view(): Promise<ProvidersState> {
    await this.load();
    return {
      active: this.state.active,
      providers: providerIds.map((id) => {
        const p = this.resolve(id);
        return {
          id,
          name: p.preset.name,
          label: p.preset.label,
          kind: p.preset.kind,
          baseUrl: p.baseUrl,
          model: p.model,
          keyRequired: p.preset.keyRequired,
          hasKey: !!p.apiKey,
          keyHint:
            p.apiKey && p.apiKey.length >= 12 ? '…' + p.apiKey.slice(-4) : '',
        };
      }),
      ...(this.warning ? { warning: this.warning } : {}),
    };
  }
  update(id: ProviderId, input: unknown) {
    return this.serial(async () => {
      await this.load();
      const parsed = providerUpdateSchema.safeParse(input);
      if (!parsed.success)
        throw new AppError(
          parsed.error.issues[0]?.message ?? 'Invalid provider settings.',
          400,
        );
      const patch = parsed.data;
      const preset = providerPresets[id];
      if (
        preset.kind === 'codex' &&
        (patch.baseUrl !== undefined || patch.apiKey || patch.clearKey)
      )
        throw new AppError(
          'Codex uses your ChatGPT login and has no base URL or API key.',
          400,
        );
      const next: StoredProvider = {
        ...(this.state.providers[id] ?? { model: '' }),
      };
      // Only a custom URL is stored, so presets keep following their defaults.
      if (patch.baseUrl !== undefined)
        next.baseUrl =
          patch.baseUrl && patch.baseUrl !== preset.baseUrl
            ? patch.baseUrl
            : undefined;
      if (patch.model !== undefined) next.model = patch.model;
      if (patch.clearKey) delete next.apiKey;
      if (patch.apiKey) next.apiKey = patch.apiKey;
      const baseUrl = next.baseUrl || preset.baseUrl;
      if (next.apiKey && baseUrl) {
        const url = new URL(baseUrl);
        if (url.protocol === 'http:' && !isLoopbackHost(url.hostname))
          throw new AppError(
            'API keys are only sent over https, except to this computer.',
            400,
          );
      }
      const state: Stored = {
        ...this.state,
        active: patch.activate ? id : this.state.active,
        providers: { ...this.state.providers, [id]: next },
      };
      await writeJsonAtomic(this.file, state);
      this.state = state;
      this.warning = undefined;
      return this.view();
    });
  }
}
