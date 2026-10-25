export type TextRange = { from: number; to: number };
// Abbreviations after which Intl.Segmenter may wrongly end a sentence.
const ABBREVIATION =
  /(?:^|[\s(])(?:dr|mr|mrs|ms|prof|fig|vs|e\.g|i\.e|et al|рис|см|им)\.\s*$/iu;
const segmenter = new Intl.Segmenter(undefined, { granularity: 'sentence' });
/** Sentence ranges without surrounding whitespace, skipping blank segments. */
function sentences(text: string): TextRange[] {
  const result: TextRange[] = [];
  let merge = false;
  for (const { index, segment } of segmenter.segment(text)) {
    const lead = segment.length - segment.trimStart().length;
    const body = segment.trim();
    if (!body) continue;
    const range = { from: index + lead, to: index + lead + body.length };
    const last = result.at(-1);
    if (merge && last) last.to = range.to;
    else result.push(range);
    merge = ABBREVIATION.test(segment) && !segment.includes('\n');
  }
  return result;
}
/** Full sentences touched by the cursor or selection, or null when there is no text. */
export function sentenceRange(
  text: string,
  from: number,
  to = from,
): TextRange | null {
  const all = sentences(text);
  if (!all.length) return null;
  if (to > from) {
    const touched = all.filter((s) => s.from < to && s.to > from);
    if (touched.length)
      return { from: touched[0].from, to: touched.at(-1)!.to };
  }
  const containing = all.find((s) => s.from <= from && from <= s.to);
  if (containing) return { ...containing };
  // Between sentences or paragraphs: prefer the sentence before the cursor.
  const before = all.filter((s) => s.to <= from).at(-1);
  return { ...(before ?? all[0]) };
}
