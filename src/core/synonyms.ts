import type { TextRange } from './sentences';
import {
  MAX_SYNONYMIZER_CONTEXT,
  MAX_SYNONYMIZER_TEXT,
  type SynonymGroup,
  type SynonymizerInput,
} from '../shared/synonyms';

export function synonymizerScope(
  text: string,
  selection: TextRange,
  cursor: number,
) {
  const selected = !!text.slice(selection.from, selection.to).trim();
  const range = selected ? selection : { from: 0, to: text.length };
  const limited = range.to - range.from > MAX_SYNONYMIZER_TEXT;
  const from =
    limited && !selected
      ? Math.max(
          0,
          Math.min(
            cursor - MAX_SYNONYMIZER_TEXT / 2,
            range.to - MAX_SYNONYMIZER_TEXT,
          ),
        )
      : range.from;
  const to = Math.min(range.to, from + MAX_SYNONYMIZER_TEXT);
  const input: SynonymizerInput = {
    text: text.slice(from, to),
    contextBefore: text.slice(
      Math.max(0, from - MAX_SYNONYMIZER_CONTEXT),
      from,
    ),
    contextAfter: text.slice(to, to + MAX_SYNONYMIZER_CONTEXT),
  };
  return { from, input, limited, selected };
}

/** Remove the applied group and shift later groups by the length change. */
export function remainingSynonymGroups(
  groups: SynonymGroup[],
  replaced: TextRange,
  length: number,
) {
  const shift = length - (replaced.to - replaced.from);
  return groups.flatMap((g) => {
    if (g.to <= replaced.from) return [g];
    if (g.from >= replaced.to)
      return [{ ...g, from: g.from + shift, to: g.to + shift }];
    return [];
  });
}
