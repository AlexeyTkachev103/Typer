import { z } from 'zod';
export const providerIds = [
  'codex',
  'openai',
  'openrouter',
  'anthropic',
  'gemini',
  'groq',
  'deepseek',
  'ollama',
  'ollamacloud',
  'lmstudio',
  'custom',
] as const;
export const providerIdSchema = z.enum(providerIds);
export type ProviderId = z.infer<typeof providerIdSchema>;
export type ProviderPreset = {
  name: string;
  label: string;
  kind: 'codex' | 'openai-compatible';
  baseUrl: string;
  keyRequired: boolean;
  local?: boolean;
  /** Hide embeddings, speech, image and moderation models from the list. */
  chatOnly?: boolean;
  /** The native model list expects x-api-key instead of a bearer token. */
  modelsAuth?: 'x-api-key';
  /** Verifies the key when the model list is public. */
  keyCheckPath?: string;
  /** The model list is public and no key check exists, so the key is first verified by a suggestion. */
  publicModels?: boolean;
};
export const providerPresets: Record<ProviderId, ProviderPreset> = {
  codex: {
    name: 'Codex',
    label: 'ChatGPT (Codex login)',
    kind: 'codex',
    baseUrl: '',
    keyRequired: false,
  },
  openai: {
    name: 'OpenAI',
    label: 'OpenAI API',
    kind: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    keyRequired: true,
    chatOnly: true,
  },
  openrouter: {
    name: 'OpenRouter',
    label: 'OpenRouter',
    kind: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyRequired: true,
    keyCheckPath: '/key',
  },
  anthropic: {
    name: 'Anthropic',
    label: 'Anthropic (Claude)',
    kind: 'openai-compatible',
    baseUrl: 'https://api.anthropic.com/v1',
    keyRequired: true,
    modelsAuth: 'x-api-key',
  },
  gemini: {
    name: 'Gemini',
    label: 'Google Gemini',
    kind: 'openai-compatible',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyRequired: true,
  },
  groq: {
    name: 'Groq',
    label: 'Groq',
    kind: 'openai-compatible',
    baseUrl: 'https://api.groq.com/openai/v1',
    keyRequired: true,
  },
  deepseek: {
    name: 'DeepSeek',
    label: 'DeepSeek',
    kind: 'openai-compatible',
    baseUrl: 'https://api.deepseek.com',
    keyRequired: true,
  },
  ollama: {
    name: 'Ollama',
    label: 'Ollama (local)',
    kind: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:11434/v1',
    keyRequired: false,
    local: true,
  },
  ollamacloud: {
    name: 'Ollama Cloud',
    label: 'Ollama Cloud',
    kind: 'openai-compatible',
    baseUrl: 'https://ollama.com/v1',
    keyRequired: true,
    publicModels: true,
  },
  lmstudio: {
    name: 'LM Studio',
    label: 'LM Studio (local)',
    kind: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:1234/v1',
    keyRequired: false,
    local: true,
  },
  custom: {
    name: 'Custom',
    label: 'Custom (OpenAI-compatible)',
    kind: 'openai-compatible',
    baseUrl: '',
    keyRequired: false,
  },
};
export function isLoopbackHost(hostname: string) {
  return (
    hostname === 'localhost' ||
    hostname === '[::1]' ||
    /^127(\.\d{1,3}){3}$/.test(hostname)
  );
}
export const baseUrlSchema = z
  .string()
  .trim()
  .max(500)
  .refine(
    (value) => {
      if (!value) return true;
      try {
        const url = new URL(value);
        return (
          ['http:', 'https:'].includes(url.protocol) &&
          !url.username &&
          !url.password &&
          !url.search &&
          !url.hash
        );
      } catch {
        return false;
      }
    },
    {
      message:
        'Enter an http:// or https:// base URL without credentials, query, or fragment.',
    },
  )
  .transform((value) => value.replace(/\/+$/, ''));
export const providerUpdateSchema = z
  .object({
    baseUrl: baseUrlSchema.optional(),
    apiKey: z
      .string()
      .trim()
      .max(1000)
      .regex(/^[\x21-\x7e]*$/, {
        message: 'The API key contains unsupported characters.',
      })
      .optional(),
    clearKey: z.boolean().optional(),
    model: z.string().trim().max(200).optional(),
    activate: z.boolean().optional(),
  })
  .strict();
export type ProviderUpdate = z.input<typeof providerUpdateSchema>;
/** What the browser may see: keys are reduced to presence and a short hint. */
export type ProviderView = {
  id: ProviderId;
  name: string;
  label: string;
  kind: ProviderPreset['kind'];
  baseUrl: string;
  model: string;
  keyRequired: boolean;
  hasKey: boolean;
  keyHint: string;
};
export type ProvidersState = {
  active: ProviderId;
  providers: ProviderView[];
  warning?: string;
};
