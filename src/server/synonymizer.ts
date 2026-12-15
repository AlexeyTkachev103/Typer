import { z } from 'zod';
import { AppError } from '../shared/contracts';
import type { SynonymGroup, SynonymizerInput } from '../shared/synonyms';

const resultSchema = z.object({ suggestions: z.array(z.unknown()).max(12) });
const groupSchema = z.object({
  original: z.string().trim().min(1).max(500),
  variants: z.array(z.string().max(800)).min(2).max(6),
});
const words = new Intl.Segmenter(undefined, { granularity: 'word' });

function invalidResult() {
  return new AppError(
    'The model did not return usable alternatives. Try again or choose another model.',
    502,
  );
}

/** Locate exact, unambiguous excerpts rather than trusting offsets from a model. */
export function parseSynonymGroups(input: SynonymizerInput, answer: string) {
  const json = answer
    .trim()
    .replace(/^```(?:json)?[\t ]*\r?\n([\s\S]*?)\r?\n```$/i, '$1');
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw invalidResult();
  }
  const result = resultSchema.safeParse(value);
  if (!result.success) throw invalidResult();

  const { text, contextBefore, contextAfter } = input;
  const offset = contextBefore.length;
  const whole = contextBefore + text + contextAfter;
  // Include nearby context so a clipped excerpt cannot match half a word.
  const boundaries = new Set([whole.length]);
  for (const { index } of words.segment(whole)) boundaries.add(index);

  const groups: SynonymGroup[] = [];
  for (const entry of result.data.suggestions) {
    const group = groupSchema.safeParse(entry);
    if (!group.success) continue;
    const { original, variants } = group.data;
    const matches: number[] = [];
    for (
      let at = text.indexOf(original);
      at >= 0;
      at = text.indexOf(original, at + 1)
    ) {
      if (
        boundaries.has(offset + at) &&
        boundaries.has(offset + at + original.length)
      )
        matches.push(at);
      if (matches.length > 1) break;
    }
    if (matches.length !== 1) continue;
    const from = matches[0];
    const to = from + original.length;
    if (groups.some((g) => from < g.to && g.from < to)) continue;

    const seen = new Set([original.normalize().toLowerCase()]);
    const distinct: string[] = [];
    for (const variant of variants) {
      const clean = variant.replace(/\r\n?/g, '\n').trim();
      const key = clean.normalize().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      distinct.push(clean);
      if (distinct.length === 3) break;
    }
    if (distinct.length < 2) continue;
    groups.push({ from, to, original, variants: distinct });
    if (groups.length === 4) break;
  }
  return groups.sort((a, b) => a.from - b.from);
}
