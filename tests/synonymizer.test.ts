import { expect, it } from 'vitest';
import { remainingSynonymGroups, synonymizerScope } from '../src/core/synonyms';
import { parseSynonymGroups } from '../src/server/synonymizer';
import {
  MAX_SYNONYMIZER_CONTEXT,
  MAX_SYNONYMIZER_TEXT,
  synonymizerInputSchema,
} from '../src/shared/synonyms';

it('grounds fenced JSON in the draft and removes duplicates, hallucinations and overlaps', () => {
  const text = 'A clear report. It explains the findings.';
  const input = synonymizerInputSchema.parse({ text });
  const answer = JSON.stringify({
    suggestions: [
      {
        original: 'It explains the findings.',
        variants: ['It explains the results.', 'It clarifies the findings.'],
      },
      { original: 'findings', variants: ['results', 'observations'] },
      {
        original: 'clear',
        variants: ['clear', 'Lucid', 'lucid', 'straightforward'],
      },
      { original: 'not in draft', variants: ['one', 'two'] },
    ],
  });
  expect(parseSynonymGroups(input, '```json\n' + answer + '\n```')).toEqual([
    {
      from: 2,
      to: 7,
      original: 'clear',
      variants: ['Lucid', 'straightforward'],
    },
    {
      from: 16,
      to: text.length,
      original: 'It explains the findings.',
      variants: ['It explains the results.', 'It clarifies the findings.'],
    },
  ]);
});

it('does not trust ambiguous matches, partial words, or missing alternatives', () => {
  const clear = { original: 'clear', variants: ['lucid', 'direct'] };
  const json = (...suggestions: unknown[]) => JSON.stringify({ suggestions });
  const input = synonymizerInputSchema.parse({
    text: 'clear and clear, but no clearer.',
  });
  expect(parseSynonymGroups(input, json(clear))).toEqual([]);
  const clipped = synonymizerInputSchema.parse({
    text: 'clear',
    contextBefore: 'un',
  });
  expect(parseSynonymGroups(clipped, json(clear))).toEqual([]);
  const word = synonymizerInputSchema.parse({ text: 'clear, not clearer.' });
  expect(
    parseSynonymGroups(word, json({ ...clear, variants: ['clear', 'lucid'] })),
  ).toEqual([]);
  expect(parseSynonymGroups(word, json(clear))[0]?.from).toBe(0);
  expect(() => parseSynonymGroups(word, 'not JSON')).toThrow(
    'did not return usable alternatives',
  );
});

it('searches the selection with context and bounds large drafts around the cursor', () => {
  const chosen = synonymizerScope('A clear report.', { from: 2, to: 7 }, 7);
  expect(chosen).toEqual({
    from: 2,
    input: { text: 'clear', contextBefore: 'A ', contextAfter: ' report.' },
    selected: true,
    limited: false,
  });
  const text = 'Out of scope. '.repeat(700) + 'Relevant wording.';
  const cursor = text.length;
  const scope = synonymizerScope(text, { from: cursor, to: cursor }, cursor);
  expect(scope.limited).toBe(true);
  expect(scope.input.text).toBe(text.slice(-MAX_SYNONYMIZER_TEXT));
  expect(scope.input.contextBefore).toHaveLength(MAX_SYNONYMIZER_CONTEXT);
  expect(scope.input.contextAfter).toBe('');
});

it('repositions later matches after a replacement without moving earlier ones', () => {
  const earlier = { from: 1, to: 4, original: 'old', variants: ['one', 'two'] };
  const chosen = {
    from: 5,
    to: 10,
    original: 'clear',
    variants: ['lucid', 'direct'],
  };
  const later = {
    from: 15,
    to: 20,
    original: 'final',
    variants: ['last', 'closing'],
  };
  expect(remainingSynonymGroups([earlier, chosen, later], chosen, 6)).toEqual([
    earlier,
    { ...later, from: 16, to: 21 },
  ]);
});
