import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { DraftSession } from '../core/session';
import { sentenceRange, type TextRange } from '../core/sentences';
import {
  MAX_REPHRASE_LENGTH,
  type Draft,
  type DraftSummary,
  type ConnectionStatus,
  type RephraseMode,
  type WritingSettings,
} from '../shared/contracts';
import { api } from './api';
import { Editor, type EditorHandle } from './Editor';
import { RephraseMenu } from './RephraseMenu';
import { Icon } from './icons';
import { ProviderSettings } from './ProviderSettings';
import { Synonymizer } from './Synonymizer';
import { useAssistant } from './useAssistant';
import { useTheme } from './useTheme';
function remember(id: string) {
  try {
    localStorage.setItem('quill:last-document', id);
  } catch {
    /* Optional preference. */
  }
}
function exportDraft(draft: Draft, extension = 'md') {
  const url = URL.createObjectURL(
    new Blob([draft.text], { type: 'text/plain;charset=utf-8' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download =
    (draft.title.replace(/[<>:"/\\|?*]/g, '-') || 'Untitled draft') +
    '.' +
    extension;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export default function App() {
  const { theme, toggleTheme } = useTheme();
  const [session] = useState(() => new DraftSession(api.save, sessionStorage));
  const state = useSyncExternalStore(session.subscribe, session.snapshot),
    draft = state.draft;
  const [documents, setDocuments] = useState<DraftSummary[]>([]);
  const [panel, setPanel] = useState<
    'library' | 'settings' | 'synonymizer' | null
  >(null);
  const [notice, setNotice] = useState(''),
    [connection, setConnection] = useState<ConnectionStatus | null>(null);
  const [checking, setChecking] = useState(false),
    [deleting, setDeleting] = useState(false);
  const statusCheck = useRef<AbortController | null>(null);
  const cursor = useRef(0),
    selection = useRef<TextRange>({ from: 0, to: 0 }),
    editor = useRef<EditorHandle>(null),
    fileInput = useRef<HTMLInputElement>(null);
  const [rephraseRange, setRephraseRange] = useState<TextRange | null>(null);
  const { controller, suggestion } = useAssistant();
  const refresh = async () => {
    const result = await api.list();
    setDocuments(result.documents);
    if (result.warnings.length) setNotice(result.warnings[0]);
    return result.documents;
  };
  const status = async () => {
    statusCheck.current?.abort();
    const check = new AbortController();
    statusCheck.current = check;
    const timeout = setTimeout(
      () =>
        check.abort(
          new DOMException('Connection check timed out.', 'TimeoutError'),
        ),
      18_000,
    );
    setChecking(true);
    try {
      const result = await api.status(check.signal);
      if (statusCheck.current === check) setConnection(result);
    } catch {
      if (statusCheck.current !== check) return;
      setConnection({
        connected: false,
        message:
          check.signal.reason?.name === 'TimeoutError'
            ? 'The connection check timed out. Try again.'
            : 'The local service is unavailable. Check that Typer is running.',
        models: [],
      });
    } finally {
      clearTimeout(timeout);
      if (statusCheck.current === check) {
        statusCheck.current = null;
        setChecking(false);
      }
    }
  };
  const act = (fn: () => Promise<unknown>) => {
    setNotice('');
    void fn().catch((e) =>
      setNotice(e instanceof Error ? e.message : 'Something went wrong.'),
    );
  };
  useEffect(() => {
    if (!panel) return;
    const previous = document.activeElement as HTMLElement | null;
    const drawer = document.querySelector<HTMLElement>('.drawer');
    const controls = () =>
      Array.from(
        drawer?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not([hidden]), textarea, select, [tabindex="0"]',
        ) ?? [],
      ).filter((el) => el.offsetParent !== null);
    controls()[0]?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setPanel(null);
        return;
      }
      if (event.key !== 'Tab') return;
      const items = controls(),
        first = items[0],
        last = items.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('keydown', keydown);
      queueMicrotask(() => previous?.focus());
    };
  }, [panel]);
  useEffect(() => {
    let active = true;
    void (async () => {
      const list = await refresh();
      let last: string | null = null;
      try {
        last = localStorage.getItem('quill:last-document');
      } catch {
        /* Optional preference. */
      }
      const id = list.find((d) => d.id === last)?.id ?? list[0]?.id,
        opened = id ? await api.get(id) : await api.create();
      if (active) {
        session.open(opened);
        remember(opened.id);
        await refresh();
      }
    })().catch((e) => setNotice(e.message));
    void status();
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (session.state.phase !== 'saved') {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    const visibility = () => {
      if (document.visibilityState === 'hidden') void session.flush();
    };
    window.addEventListener('beforeunload', beforeUnload);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      active = false;
      statusCheck.current?.abort();
      statusCheck.current = null;
      session.dispose();
      window.removeEventListener('beforeunload', beforeUnload);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [session]);
  useEffect(() => {
    if (draft) void refresh().catch(() => {});
  }, [draft?.revision, draft?.id]);
  useEffect(() => {
    if (draft)
      controller.update(
        {
          documentId: draft.id,
          revision: session.state.editRevision,
          text: draft.text,
          cursor: Math.min(cursor.current, draft.text.length),
          settings: draft.settings,
        },
        false,
      );
  }, [draft?.id, draft?.settings, controller, session]);
  const editSettings = (patch: Partial<WritingSettings>) => {
    if (draft) session.edit({ settings: { ...draft.settings, ...patch } });
  };
  const openDraft = async (id: string) => {
    controller.dismiss();
    if (!(await session.flush())) return;
    const next = await api.get(id);
    cursor.current = 0;
    session.open(next);
    remember(id);
    setPanel(null);
    setDeleting(false);
  };
  const newDraft = async (title?: string, text?: string) => {
    controller.dismiss();
    if (!(await session.flush())) return;
    const next = await api.create(title, text);
    cursor.current = 0;
    session.open(next);
    remember(next.id);
    await refresh();
    setPanel(null);
  };
  const saveCopy = async () => {
    if (!draft) return;
    const copy = await api.create(
      (draft.title + ' — copy').slice(0, 180),
      draft.text,
    );
    const saved = await api.save({ ...copy, settings: draft.settings });
    session.open(saved);
    remember(saved.id);
    await refresh();
    setNotice('Your edits were saved as a separate draft.');
  };
  const importFile = async (file: File) => {
    if (!/\.(md|txt)$/i.test(file.name))
      throw new Error('Choose a .md or .txt file.');
    if (file.size > 640000)
      throw new Error('Use a document with at most 160,000 characters.');
    const text = await file.text();
    if (text.length > 160000)
      throw new Error('Documents can contain up to 160,000 characters.');
    await newDraft(
      file.name.replace(/\.(md|txt)$/i, '').slice(0, 180) || 'Imported draft',
      text,
    );
  };
  const remove = async () => {
    if (!draft || !(await session.flush())) return;
    await api.delete(session.state.draft!);
    try {
      sessionStorage.removeItem('quill:recovery:' + draft.id);
    } catch {
      /* Optional recovery. */
    }
    const list = await refresh(),
      next = list.length ? await api.get(list[0].id) : await api.create();
    session.open(next);
    remember(next.id);
    setDeleting(false);
    setPanel(null);
  };
  const openRephrase = () => {
    const current = session.state.draft;
    if (!current) return;
    const range = sentenceRange(
      current.text,
      selection.current.from,
      selection.current.to,
    );
    controller.dismiss();
    if (!range) setNotice('Place the cursor in a sentence to rephrase it.');
    else if (range.to - range.from > MAX_REPHRASE_LENGTH)
      setNotice('Select up to about 6,000 characters to rephrase.');
    else setRephraseRange(range);
  };
  const closeRephrase = useCallback(() => {
    setRephraseRange(null);
    editor.current?.focus();
  }, []);
  const pickRephrase = (mode: RephraseMode) => {
    const range = rephraseRange;
    // Refocus the editor before requesting, so its focus handling cannot clear the new preview.
    closeRephrase();
    if (range) controller.rephrase(mode, range);
  };
  const words = draft?.text.trim() ? draft.text.trim().split(/\s+/u).length : 0;
  const rewriting = !!suggestion.replace;
  const suggestionMessage =
    suggestion.phase === 'ready'
      ? rewriting
        ? 'Tab to replace'
        : 'Tab to accept'
      : suggestion.phase === 'loading'
        ? rewriting
          ? 'Rewriting…'
          : 'Writing a suggestion…'
        : suggestion.message;
  const runPreviewAction = (action: () => void) => {
    // Return focus before the action hides the button that was pressed.
    editor.current?.focus();
    action();
  };
  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <Icon name="quill" size={20} />
          <span>Typer</span>
        </div>
        <nav className="top-actions" aria-label="Workspace">
          <button
            className="text-button"
            aria-label="Open library"
            aria-expanded={panel === 'library'}
            onClick={() => {
              controller.dismiss();
              setPanel(panel === 'library' ? null : 'library');
            }}
          >
            <Icon name="library" />
            <span>Library</span>
          </button>
          <button
            className="text-button"
            aria-label="Synonymizer"
            aria-expanded={panel === 'synonymizer'}
            disabled={!draft}
            onClick={() => {
              controller.dismiss();
              setRephraseRange(null);
              setPanel(panel === 'synonymizer' ? null : 'synonymizer');
            }}
          >
            <Icon name="synonyms" />
            <span>Synonymizer</span>
          </button>
          <button
            className="text-button"
            aria-label="Writing settings"
            aria-expanded={panel === 'settings'}
            title="Writing settings"
            onClick={() => {
              controller.dismiss();
              setPanel(panel === 'settings' ? null : 'settings');
            }}
          >
            <Icon name="settings" />
            <span>Settings</span>
          </button>
          <button
            className="icon-button"
            aria-label="Dark theme"
            aria-pressed={theme === 'dark'}
            title={
              theme === 'dark'
                ? 'Switch to light theme'
                : 'Switch to dark theme'
            }
            onClick={toggleTheme}
          >
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
          </button>
        </nav>
      </header>
      {connection && !connection.connected && !checking && (
        <div className="notice connection-notice" inert={!!panel}>
          <span role="status">{connection.message}</span>
          <button
            className="text-button"
            onClick={() => {
              controller.dismiss();
              setPanel('settings');
            }}
          >
            Review connection
          </button>
        </div>
      )}
      {notice && (
        <div className="notice" role="status">
          <span>{notice}</span>
          <button
            className="icon-button"
            aria-label="Dismiss notice"
            onClick={() => setNotice('')}
          >
            <Icon name="close" size={16} />
          </button>
        </div>
      )}
      {state.phase === 'error' && (
        <div className="save-error" role="alert">
          <span>{state.error}</span>
          <div className="error-actions">
            <button onClick={() => act(saveCopy)}>Save a copy</button>
            <button onClick={() => draft && exportDraft(draft)}>
              Export edits
            </button>
            <button
              onClick={() =>
                act(async () => {
                  if (draft) {
                    const saved = await api.get(draft.id);
                    session.open(saved, true);
                  }
                })
              }
            >
              Reload saved version
            </button>
            <button onClick={() => act(() => session.retry())}>
              Retry save
            </button>
          </div>
        </div>
      )}
      <main className="workspace" inert={!!panel}>
        {draft ? (
          <article className="writing-page">
            <input
              className="document-title"
              aria-label="Document title"
              maxLength={180}
              value={draft.title}
              onChange={(e) => session.edit({ title: e.target.value })}
              onBlur={() => {
                if (!session.state.draft?.title.trim())
                  session.edit({ title: 'Untitled draft' });
                void session.flush();
              }}
            />
            <div
              onBlur={(event) => {
                // Preview controls are part of the editor's focus area.
                if (event.currentTarget.contains(event.relatedTarget)) return;
                controller.dismiss();
                void session.flush();
              }}
            >
              <Editor
                key={draft.id}
                text={draft.text}
                suggestion={suggestion}
                ref={editor}
                onUpdate={(text, position, changed, range) => {
                  cursor.current = position;
                  selection.current = range;
                  if (changed && text !== session.state.draft?.text)
                    session.edit({ text });
                  const current = session.state.draft;
                  if (current)
                    controller.update(
                      {
                        documentId: current.id,
                        revision: session.state.editRevision,
                        text,
                        cursor: position,
                        settings: current.settings,
                      },
                      changed && panel !== 'synonymizer',
                    );
                }}
                onAccept={() => controller.accept()}
                onRequest={(alternative) => controller.request(alternative)}
                onRephraseMenu={openRephrase}
                onDismiss={() => controller.dismiss()}
              />
              <div className="suggestion-row">
                <div
                  className={'suggestion-status ' + suggestion.phase}
                  data-testid="suggestion-status"
                  role="status"
                >
                  {suggestion.phase === 'ready' ? (
                    <>
                      <span className="keyboard-hint">{suggestionMessage}</span>
                      <span className="touch-hint">
                        {rewriting ? 'Rewrite ready' : 'Suggestion ready'}
                      </span>
                    </>
                  ) : (
                    suggestionMessage
                  )}
                </div>
                {suggestion.phase === 'ready' && (
                  <div
                    className="suggestion-actions"
                    role="group"
                    aria-label="Suggestion actions"
                    // Some browsers blur the editor without focusing a tapped button.
                    onPointerDown={(event) => event.preventDefault()}
                  >
                    <span id="suggestion-preview" className="visually-hidden">
                      {suggestion.text}
                    </span>
                    <button
                      className="text-button accept-button"
                      aria-describedby="suggestion-preview"
                      onClick={() =>
                        runPreviewAction(() =>
                          editor.current?.acceptSuggestion(),
                        )
                      }
                    >
                      {rewriting ? 'Replace' : 'Accept'}
                    </button>
                    <button
                      className="text-button"
                      onClick={() =>
                        runPreviewAction(() => controller.request(true))
                      }
                    >
                      Try again
                    </button>
                    <button
                      className="text-button"
                      onClick={() =>
                        runPreviewAction(() => controller.dismiss())
                      }
                    >
                      Dismiss
                    </button>
                  </div>
                )}
              </div>
            </div>
            <div className="document-bottom">
              <span>
                {words.toLocaleString()} {words === 1 ? 'word' : 'words'}
              </span>
              <div className="draft-save-status">
                <span className={'save-indicator ' + state.phase} />
                <span data-testid="save-status">
                  {state.phase === 'saved'
                    ? 'Saved'
                    : state.phase === 'saving'
                      ? 'Saving…'
                      : state.phase === 'error'
                        ? 'Not saved'
                        : 'Unsaved changes'}
                </span>
              </div>
              <div className="document-actions">
                <button
                  className="subtle-button"
                  title="Rewrite the sentences at the cursor (Alt+R)"
                  aria-haspopup="menu"
                  aria-expanded={!!rephraseRange}
                  // Keep the editor focused so its selection is not lost.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() =>
                    rephraseRange ? closeRephrase() : openRephrase()
                  }
                >
                  <Icon name="rephrase" size={15} />
                  Rephrase
                </button>
                {rephraseRange && (
                  <RephraseMenu onPick={pickRephrase} onClose={closeRephrase} />
                )}
                <button
                  className="subtle-button"
                  aria-label="Export draft"
                  onClick={() => exportDraft(draft)}
                >
                  <Icon name="download" size={15} />
                  Export
                </button>
              </div>
            </div>
          </article>
        ) : (
          <div className="loading-page">
            {notice
              ? 'Your drafts are preserved. Restart the local service, then reload this page.'
              : 'Opening your writing space…'}
          </div>
        )}
      </main>
      {panel && (
        <button
          className="panel-backdrop"
          aria-label="Close panel"
          onClick={() => setPanel(null)}
        />
      )}
      {panel === 'library' && (
        <aside
          className="drawer library-drawer"
          role="dialog"
          aria-modal="true"
          aria-label="Draft library"
        >
          <div className="drawer-heading">
            <h2>Library</h2>
            <button
              className="icon-button"
              aria-label="Close library"
              onClick={() => setPanel(null)}
            >
              <Icon name="close" />
            </button>
          </div>
          <button
            className="primary-button"
            aria-label="New draft"
            onClick={() => act(() => newDraft())}
          >
            <Icon name="plus" />
            New draft
          </button>
          <div className="library-list">
            {documents.map((d) => (
              <button
                key={d.id}
                className={
                  'draft-item ' + (d.id === draft?.id ? 'selected' : '')
                }
                aria-label={d.title}
                onClick={() => act(() => openDraft(d.id))}
              >
                <Icon name="file" />
                <span>
                  <strong>{d.id === draft?.id ? draft.title : d.title}</strong>
                  <small>
                    {new Date(d.updatedAt).toLocaleDateString(undefined, {
                      month: 'short',
                      day: 'numeric',
                    })}
                  </small>
                </span>
                {d.id === draft?.id && <span className="selected-dot" />}
              </button>
            ))}
          </div>
          <div className="library-bottom">
            <button
              className="secondary-button"
              onClick={() => fileInput.current?.click()}
            >
              <Icon name="upload" />
              Import .txt or .md
            </button>
            <input
              ref={fileInput}
              type="file"
              accept=".txt,.md"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) act(() => importFile(file));
              }}
            />
            {draft && (
              <>
                <button
                  className="delete-button"
                  onClick={() => setDeleting(!deleting)}
                >
                  <Icon name="trash" size={16} />
                  Delete current draft
                </button>
                {deleting && (
                  <div className="delete-confirm">
                    <p>Delete “{draft.title}” from this computer?</p>
                    <button onClick={() => act(remove)}>Delete draft</button>
                    <button onClick={() => setDeleting(false)}>
                      Keep draft
                    </button>
                  </div>
                )}
              </>
            )}
            <button
              className="secondary-button"
              onClick={() => draft && exportDraft(draft, 'txt')}
            >
              Export as plain text
            </button>
            <p className="local-note">Drafts are saved on this computer.</p>
          </div>
        </aside>
      )}
      {panel === 'synonymizer' && draft && (
        <Synonymizer
          key={draft.id}
          hasText={!!draft.text.trim()}
          getSource={() => ({
            text: editor.current?.getText() ?? draft.text,
            cursor: cursor.current,
            selection: selection.current,
          })}
          onClose={() => setPanel(null)}
          onReplace={(expected, group, variant) =>
            session.state.draft?.id === draft.id &&
            (editor.current?.replaceRange(expected, group, variant) ?? false)
          }
        />
      )}
      {panel === 'settings' && (
        <aside
          className="drawer settings-drawer"
          role="dialog"
          aria-modal="true"
          aria-label="Writing settings panel"
        >
          <div className="drawer-heading">
            <h2>Writing settings</h2>
            <button
              className="icon-button"
              aria-label="Close settings"
              onClick={() => setPanel(null)}
            >
              <Icon name="close" />
            </button>
          </div>
          <ProviderSettings
            connection={connection}
            checking={checking}
            onCheck={() => void status()}
            onChange={() => controller.dismiss()}
          />
          {draft && (
            <div className="settings-fields">
              <label className="toggle-row">
                <span>
                  <strong>Automatic suggestions</strong>
                  <small>After a short pause in your writing</small>
                </span>
                <input
                  type="checkbox"
                  checked={draft.settings.automatic}
                  onChange={(e) =>
                    editSettings({ automatic: e.target.checked })
                  }
                />
              </label>
              <label>
                Role prompt
                <textarea
                  rows={8}
                  maxLength={30000}
                  placeholder="Describe the role, tone, and writing rules Typer should follow."
                  value={draft.settings.rolePrompt}
                  onChange={(e) => editSettings({ rolePrompt: e.target.value })}
                />
                <small>
                  Paste your own instructions, such as an academic editor role.
                  Saved with this draft and used for every continuation. Up to
                  30,000 characters.
                </small>
              </label>
              <label>
                Writing brief
                <textarea
                  rows={3}
                  maxLength={12000}
                  placeholder="What are you exploring? Where should this go?"
                  value={draft.settings.brief}
                  onChange={(e) => editSettings({ brief: e.target.value })}
                />
              </label>
              <div className="field-pair">
                <label>
                  Style
                  <select
                    value={draft.settings.style}
                    onChange={(e) =>
                      editSettings({
                        style: e.target.value as WritingSettings['style'],
                      })
                    }
                  >
                    <option value="academic">Academic</option>
                    <option value="general">General</option>
                  </select>
                </label>
                <label>
                  Language
                  <select
                    value={draft.settings.language}
                    onChange={(e) => editSettings({ language: e.target.value })}
                  >
                    <option value="auto">Match the draft</option>
                    <option>English</option>
                    <option>Russian</option>
                    <option>Spanish</option>
                    <option>French</option>
                    <option>German</option>
                    <option>Chinese</option>
                  </select>
                </label>
              </div>
              <label>
                Source notes
                <textarea
                  rows={6}
                  maxLength={60000}
                  placeholder="Paste findings, references, or notes to guide your continuation."
                  value={draft.settings.notes}
                  onChange={(e) => editSettings({ notes: e.target.value })}
                />
                <small>
                  Typer uses these notes as context. References and scientific
                  claims still need your review.
                </small>
              </label>
            </div>
          )}
          <p className="local-note">
            Tip: <kbd>Ctrl Space</kbd> requests a suggestion at any time.
          </p>
        </aside>
      )}
    </div>
  );
}
