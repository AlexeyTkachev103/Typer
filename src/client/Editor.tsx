import { useImperativeHandle, useLayoutEffect, useRef, type Ref } from 'react';
import {
  EditorState,
  StateEffect,
  StateField,
  Transaction,
} from '@codemirror/state';
import {
  EditorView,
  Decoration,
  WidgetType,
  keymap,
  placeholder,
  type DecorationSet,
} from '@codemirror/view';
import {
  defaultKeymap,
  history,
  historyKeymap,
  isolateHistory,
} from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import type { SuggestionState } from '../core/suggestions';
import type { TextRange } from '../core/sentences';
export type EditorHandle = { focus: () => void };
type Props = {
  id: string;
  text: string;
  suggestion: SuggestionState;
  onUpdate: (
    text: string,
    cursor: number,
    changed: boolean,
    selection: TextRange,
  ) => void;
  onAccept: () => { text: string; from: number; to: number } | null;
  onRequest: (alternative: boolean) => void;
  onRephraseMenu: () => void;
  onDismiss: () => void;
  onBlur: () => void;
  ref?: Ref<EditorHandle>;
};
type GhostValue = { text: string; cursor: number; replace?: TextRange };
const ghostEffect = StateEffect.define<GhostValue>();
class Ghost extends WidgetType {
  constructor(
    readonly text: string,
    readonly className = 'ghost-text',
  ) {
    super();
  }
  eq(other: Ghost) {
    return this.text === other.text && this.className === other.className;
  }
  toDOM() {
    const span = document.createElement('span');
    span.className = this.className;
    span.textContent = this.text;
    span.setAttribute('aria-hidden', 'true');
    return span;
  }
  get lineBreaks() {
    return this.text.split('\n').length - 1;
  }
  ignoreEvent() {
    return true;
  }
}
function decorate({ text, cursor, replace }: GhostValue, length: number) {
  if (replace) {
    // A rewrite marks the original passage and shows the new text right after it.
    const from = Math.min(replace.from, length);
    const to = Math.min(replace.to, length);
    if (from >= to) return Decoration.none;
    const original = Decoration.mark({
      class: text ? 'rephrase-original' : 'rephrase-pending',
    }).range(from, to);
    return Decoration.set(
      text.trim()
        ? [
            original,
            Decoration.widget({
              widget: new Ghost(text.trim(), 'ghost-text rephrase-text'),
              side: 1,
            }).range(to),
          ]
        : [original],
      true,
    );
  }
  return text
    ? Decoration.set([
        Decoration.widget({ widget: new Ghost(text), side: 1 }).range(
          Math.min(cursor, length),
        ),
      ])
    : Decoration.none;
}
const ghostField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    if (tr.docChanged || tr.selection) value = Decoration.none;
    for (const effect of tr.effects)
      if (effect.is(ghostEffect))
        value = decorate(effect.value, tr.state.doc.length);
    return value;
  },
  provide: (field) => EditorView.decorations.from(field),
});
const selectionOf = (state: EditorState) => ({
  from: state.selection.main.from,
  to: state.selection.main.to,
});
export function Editor(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const latest = useRef(props);
  latest.current = props;
  useImperativeHandle(props.ref, () => ({
    focus: () => view.current?.focus(),
  }));
  useLayoutEffect(() => {
    if (!host.current) return;
    let leaveOnTab = false;
    const editor = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: latest.current.text,
        extensions: [
          history(),
          markdown(),
          ghostField,
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({
            'aria-label': 'Document text',
            role: 'textbox',
            'aria-multiline': 'true',
            spellcheck: 'true',
          }),
          placeholder('Start with a thought. See where it takes you.'),
          keymap.of([
            {
              key: 'Escape',
              run: () => {
                leaveOnTab = true;
                latest.current.onDismiss();
                return true;
              },
            },
            {
              key: 'Tab',
              run: (v) => {
                if (leaveOnTab) {
                  leaveOnTab = false;
                  return false;
                }
                const accepted = latest.current.onAccept();
                if (accepted) {
                  v.dispatch({
                    changes: {
                      from: accepted.from,
                      to: accepted.to,
                      insert: accepted.text,
                    },
                    selection: {
                      anchor: accepted.from + accepted.text.length,
                    },
                    annotations: [
                      Transaction.userEvent.of('input.complete'),
                      isolateHistory.of('full'),
                    ],
                  });
                  return true;
                }
                return latest.current.suggestion.phase === 'loading';
              },
            },
            {
              key: 'Shift-Tab',
              run: () => {
                if (leaveOnTab) {
                  leaveOnTab = false;
                  return false;
                }
                latest.current.onRequest(true);
                return true;
              },
            },
            {
              key: 'Ctrl-Space',
              run: () => {
                leaveOnTab = false;
                latest.current.onRequest(false);
                return true;
              },
            },
            {
              // CodeMirror matches the physical key when Alt is held, so non-Latin layouts work too.
              key: 'Alt-r',
              run: () => {
                leaveOnTab = false;
                latest.current.onRephraseMenu();
                return true;
              },
            },
            ...historyKeymap,
            ...defaultKeymap,
          ]),
          EditorView.domEventHandlers({
            compositionstart: () => {
              latest.current.onDismiss();
              return false;
            },
            compositionend: (_event, v) => {
              queueMicrotask(() =>
                latest.current.onUpdate(
                  v.state.doc.toString(),
                  v.state.selection.main.head,
                  true,
                  selectionOf(v.state),
                ),
              );
              return false;
            },
            blur: () => {
              latest.current.onDismiss();
              latest.current.onBlur();
              return false;
            },
          }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged || update.selectionSet) {
              leaveOnTab = false;
              latest.current.onUpdate(
                update.state.doc.toString(),
                update.state.selection.main.head,
                update.docChanged && !update.view.composing,
                selectionOf(update.state),
              );
            }
          }),
        ],
      }),
    });
    view.current = editor;
    latest.current.onUpdate(
      editor.state.doc.toString(),
      editor.state.selection.main.head,
      false,
      selectionOf(editor.state),
    );
    return () => {
      view.current = null;
      editor.destroy();
    };
  }, [props.id]);
  useLayoutEffect(() => {
    const editor = view.current;
    if (!editor) return;
    if (editor.state.doc.toString() !== props.text)
      editor.dispatch({
        changes: { from: 0, to: editor.state.doc.length, insert: props.text },
      });
  }, [props.text]);
  useLayoutEffect(() => {
    const editor = view.current;
    if (editor)
      editor.dispatch({
        effects: ghostEffect.of({
          text: props.suggestion.text,
          cursor: editor.state.selection.main.head,
          replace: props.suggestion.replace,
        }),
      });
  }, [props.suggestion]);
  return <div className="editor-shell" ref={host} />;
}
