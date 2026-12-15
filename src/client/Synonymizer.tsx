import { useEffect, useRef, useState } from 'react';
import type { TextRange } from '../core/sentences';
import { remainingSynonymGroups, synonymizerScope } from '../core/synonyms';
import { MAX_DRAFT_LENGTH } from '../shared/contracts';
import type { SynonymGroup } from '../shared/synonyms';
import { api } from './api';
import { Icon } from './icons';

type Source = { text: string; cursor: number; selection: TextRange };
type Props = {
  hasText: boolean;
  getSource: () => Source;
  onClose: () => void;
  onReplace: (
    expected: string,
    group: SynonymGroup,
    variant: string,
  ) => boolean;
};

export function Synonymizer({ hasText, getSource, onClose, onReplace }: Props) {
  const active = useRef<AbortController | null>(null);
  const findButton = useRef<HTMLButtonElement>(null);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const [result, setResult] = useState<{
    text: string;
    groups: SynonymGroup[];
  }>();
  useEffect(() => () => active.current?.abort(), []);

  const find = async () => {
    if (active.current) return;
    const { text, cursor, selection } = getSource();
    const { from, input, limited, selected } = synonymizerScope(
      text,
      selection,
      cursor,
    );
    if (!input.text.trim()) {
      setResult(undefined);
      setFeedback({
        text: 'Select some text in your draft to find alternatives.',
      });
      return;
    }
    const scope = selected
      ? limited
        ? 'the start of the selection'
        : 'the selection'
      : limited
        ? 'the text near the cursor'
        : 'the draft';
    const controller = new AbortController();
    active.current = controller;
    setLoading(true);
    setResult(undefined);
    setFeedback({ text: `Looking for alternatives in ${scope}…` });
    try {
      const { groups } = await api.synonyms(input, controller.signal);
      if (controller.signal.aborted) return;
      setResult({
        text,
        groups: groups.map((group) => ({
          ...group,
          from: group.from + from,
          to: group.to + from,
        })),
      });
      setFeedback({
        text: groups.length
          ? `Choose a replacement for any of the excerpts from ${scope}.`
          : `No alternatives found in ${scope}. Try selecting a word or a shorter passage.`,
      });
    } catch (error) {
      if (!controller.signal.aborted)
        setFeedback({
          text:
            error instanceof Error
              ? error.message
              : 'Could not find alternatives. Try again.',
          error: true,
        });
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  const replace = (group: SynonymGroup, variant: string) => {
    if (!result) return;
    const text =
      result.text.slice(0, group.from) + variant + result.text.slice(group.to);
    if (text.length > MAX_DRAFT_LENGTH) {
      setFeedback({
        text: 'This replacement would make the draft too long. Choose a shorter one.',
        error: true,
      });
      return;
    }
    findButton.current?.focus();
    if (!onReplace(result.text, group, variant)) {
      setResult(undefined);
      setFeedback({
        text: 'The draft changed. Find alternatives again.',
        error: true,
      });
      return;
    }
    const groups = remainingSynonymGroups(result.groups, group, variant.length);
    setResult({ text, groups });
    setFeedback({
      text: groups.length
        ? 'Replacement applied. You can choose another below.'
        : 'Replacement applied. Close the panel to keep writing or undo the change.',
    });
  };

  return (
    <aside
      className="drawer synonymizer-drawer"
      role="dialog"
      aria-modal="true"
      aria-labelledby="synonymizer-title"
    >
      <div className="drawer-heading">
        <h2 id="synonymizer-title">Synonymizer</h2>
        <button
          className="icon-button"
          aria-label="Close Synonymizer"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      <p className="synonymizer-intro">
        {hasText
          ? 'Try different wording for parts of this draft. Select text in the editor first to narrow the search.'
          : 'Write or paste text in the editor first.'}
      </p>
      <button
        className="primary-button"
        ref={findButton}
        disabled={!hasText}
        aria-disabled={loading}
        onClick={() => void find()}
      >
        <Icon name="synonyms" />
        Find alternatives
      </button>
      <p
        className={'synonymizer-status' + (feedback?.error ? ' error' : '')}
        role="status"
      >
        {feedback?.text}
      </p>
      {!!result?.groups.length && (
        <ul className="synonymizer-groups">
          {result.groups.map((group) => {
            const label = 'synonym-source-' + group.from;
            return (
              <li key={group.from}>
                <p className="synonym-source" id={label}>
                  {group.original}
                </p>
                <div
                  className="synonym-options"
                  role="group"
                  aria-labelledby={label}
                >
                  {group.variants.map((variant) => (
                    <button
                      className="synonym-option"
                      key={variant}
                      onClick={() => replace(group, variant)}
                    >
                      {variant}
                    </button>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}
