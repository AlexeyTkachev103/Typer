import { it, expect } from 'vitest';
import { sentenceRange } from '../src/core/sentences';
const pick = (text: string, from: number, to = from) => {
  const range = sentenceRange(text, from, to);
  return range && text.slice(range.from, range.to);
};
const text = 'First sentence. The results was good and shows improvement.';
it('selects the full sentence that contains the cursor', () => {
  expect(pick(text, text.indexOf('results'))).toBe(
    'The results was good and shows improvement.',
  );
  expect(pick(text, 2)).toBe('First sentence.');
});
it('uses the preceding sentence when the cursor ends it', () => {
  expect(pick(text, text.length)).toBe(
    'The results was good and shows improvement.',
  );
  expect(pick(text, 'First sentence.'.length)).toBe('First sentence.');
});
it('expands a selection to every sentence it touches', () => {
  expect(pick(text, 6, text.indexOf('good'))).toBe(text);
  expect(pick('One. Two. Three.', 6, 7)).toBe('Two.');
});
it('handles Russian sentences and abbreviations', () => {
  const ru = 'Первое предложение. Второе, т. е. важное! Третье?';
  expect(pick(ru, ru.indexOf('важное'))).toBe('Второе, т. е. важное!');
  const en = 'The results was good. Dr. Smith agreed, e.g. in 2020.';
  expect(pick(en, en.indexOf('Smith'))).toBe('Dr. Smith agreed, e.g. in 2020.');
  expect(pick(en, 1)).toBe('The results was good.');
});
it('treats paragraphs and headings as boundaries', () => {
  const doc = '# Heading\nNext line here.\n\nNew paragraph. Last one.';
  expect(pick(doc, 3)).toBe('# Heading');
  expect(pick(doc, doc.indexOf('line'))).toBe('Next line here.');
  expect(pick(doc, doc.indexOf('paragraph'))).toBe('New paragraph.');
  expect(pick(doc, doc.indexOf('\n\n') + 1)).toBe('Next line here.');
});
it('returns nothing for empty or whitespace-only text', () => {
  expect(sentenceRange('', 0, 0)).toBeNull();
  expect(sentenceRange('   \n  ', 2, 2)).toBeNull();
});
