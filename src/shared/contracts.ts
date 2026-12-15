import { z } from 'zod';
import type { ProviderId } from './providers';
import type { SynonymizerInput } from './synonyms';
export const settingsSchema = z.object({
  rolePrompt: z.string().max(30000).default(''),
  brief: z.string().max(12000).default(''),
  notes: z.string().max(60000).default(''),
  language: z.string().max(80).default('auto'),
  style: z.enum(['academic', 'general']).default('academic'),
  automatic: z.boolean().default(true),
  // Legacy per-draft model, kept so older drafts parse. The global provider selection replaces it.
  model: z.string().max(150).default(''),
});
export const defaultSettings = settingsSchema.parse({});
export type WritingSettings = z.infer<typeof settingsSchema>;
export const MAX_DRAFT_LENGTH = 160000;
export const draftFields = z.object({
  title: z.string().min(1).max(180),
  text: z.string().max(MAX_DRAFT_LENGTH),
  settings: settingsSchema,
});
export const draftSchema = draftFields.extend({
  schemaVersion: z.literal(1),
  id: z.uuid(),
  revision: z.number().int().nonnegative(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Draft = z.infer<typeof draftSchema>;
export type DraftSummary = Pick<
  Draft,
  'id' | 'title' | 'updatedAt' | 'revision'
>;
export const updateDraftSchema = draftFields.extend({
  expectedRevision: z.number().int().nonnegative(),
});
export const rephraseModes = [
  'rephrase',
  'shorter',
  'simpler',
  'formal',
  'grammar',
] as const;
export const rephraseModeSchema = z.enum(rephraseModes);
export type RephraseMode = z.infer<typeof rephraseModeSchema>;
/** Longest passage that can be rephrased at once. */
export const MAX_REPHRASE_LENGTH = 6000;
export const suggestionRequestSchema = z
  .object({
    requestId: z.string().min(1).max(100),
    documentId: z.string().min(1).max(100),
    revision: z.number().int().nonnegative(),
    text: z.string().max(MAX_DRAFT_LENGTH),
    cursor: z.number().int().nonnegative(),
    settings: settingsSchema,
    rejected: z.string().max(12000).optional(),
    // Present when the request rewrites text[from, to) instead of continuing at the cursor.
    rephrase: z
      .object({
        mode: rephraseModeSchema,
        from: z.number().int().nonnegative(),
        to: z.number().int().nonnegative(),
      })
      .optional(),
  })
  .refine((v) => v.cursor <= v.text.length, {
    message: 'Cursor is outside the document.',
  })
  .refine(
    ({ rephrase: r, text }) =>
      !r ||
      (r.from < r.to &&
        r.to <= text.length &&
        r.to - r.from <= MAX_REPHRASE_LENGTH),
    { message: 'The rephrase range is invalid.' },
  );
export type SuggestionRequest = z.infer<typeof suggestionRequestSchema>;
export type EditorSnapshot = Omit<
  SuggestionRequest,
  'requestId' | 'rejected' | 'rephrase'
>;
export type SuggestionEvent = { requestId: string; revision: number } & (
  | { type: 'delta'; text: string }
  | { type: 'done'; text: string }
  | { type: 'error'; message: string }
  | { type: 'cancelled' }
);
export type ModelOption = {
  id: string;
  name: string;
  isDefault: boolean;
  efforts: string[];
};
export type ConnectionStatus = {
  connected: boolean;
  message: string;
  loginRequired?: boolean;
  plan?: string;
  models: ModelOption[];
  limits?: unknown;
  provider?: ProviderId;
  providerName?: string;
};
export type WritingRequest =
  | SuggestionRequest
  | { kind: 'synonymizer'; input: SynonymizerInput; settings: WritingSettings };
export interface WritingProvider {
  status(): Promise<ConnectionStatus>;
  generate(
    request: WritingRequest,
    signal: AbortSignal,
    onDelta: (text: string) => void,
  ): Promise<string>;
  close(): Promise<void>;
}
export class AppError extends Error {
  constructor(
    message: string,
    public statusCode = 500,
  ) {
    super(message);
  }
}
