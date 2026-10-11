import { z } from 'zod';
export const settingsSchema = z.object({
  rolePrompt: z.string().max(30000).default(''),
  brief: z.string().max(12000).default(''),
  notes: z.string().max(60000).default(''),
  language: z.string().max(80).default('auto'),
  style: z.enum(['academic', 'general']).default('academic'),
  automatic: z.boolean().default(true),
  model: z.string().max(150).default(''),
});
export const defaultSettings = settingsSchema.parse({});
export type WritingSettings = z.infer<typeof settingsSchema>;
export const draftFields = z.object({
  title: z.string().min(1).max(180),
  text: z.string().max(160000),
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
export const suggestionRequestSchema = z
  .object({
    requestId: z.string().min(1).max(100),
    documentId: z.string().min(1).max(100),
    revision: z.number().int().nonnegative(),
    text: z.string().max(160000),
    cursor: z.number().int().nonnegative(),
    settings: settingsSchema,
    rejected: z.string().max(12000).optional(),
  })
  .refine((v) => v.cursor <= v.text.length, {
    message: 'Cursor is outside the document.',
  });
export type SuggestionRequest = z.infer<typeof suggestionRequestSchema>;
export type EditorSnapshot = Omit<SuggestionRequest, 'requestId' | 'rejected'>;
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
  plan?: string;
  models: ModelOption[];
  limits?: unknown;
};
export interface WritingProvider {
  status(): Promise<ConnectionStatus>;
  generate(
    request: SuggestionRequest,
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
