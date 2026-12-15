import { z } from 'zod';

export const MAX_SYNONYMIZER_TEXT = 4000;
export const MAX_SYNONYMIZER_CONTEXT = 240;

export const synonymizerInputSchema = z.object({
  text: z
    .string()
    .max(MAX_SYNONYMIZER_TEXT)
    .refine((text) => !!text.trim()),
  contextBefore: z.string().max(MAX_SYNONYMIZER_CONTEXT).default(''),
  contextAfter: z.string().max(MAX_SYNONYMIZER_CONTEXT).default(''),
});
export type SynonymizerInput = z.infer<typeof synonymizerInputSchema>;

/** Offsets into the text searched, not into the surrounding context. */
export type SynonymGroup = {
  from: number;
  to: number;
  original: string;
  variants: string[];
};
