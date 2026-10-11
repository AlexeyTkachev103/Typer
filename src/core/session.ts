import { draftSchema, type Draft } from '../shared/contracts';
type Recovery = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export type SessionState = {
  draft?: Draft;
  phase: 'saved' | 'unsaved' | 'saving' | 'error';
  error?: string;
  editRevision: number;
};
export class DraftSession {
  state: SessionState = { phase: 'saved', editRevision: 0 };
  private listeners = new Set<() => void>();
  private dirty = false;
  private timer?: ReturnType<typeof setTimeout>;
  private inFlight?: Promise<boolean>;
  constructor(
    private save: (draft: Draft) => Promise<Draft>,
    private recovery: Recovery,
  ) {}
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  snapshot = () => this.state;
  private publish(patch: Partial<SessionState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }
  private backup() {
    try {
      if (this.state.draft)
        this.recovery.setItem(
          'quill:recovery:' + this.state.draft.id,
          JSON.stringify(this.state.draft),
        );
    } catch {
      /* Server autosave still works if browser storage is unavailable. */
    }
  }
  open(draft: Draft, discardRecovery = false) {
    clearTimeout(this.timer);
    this.dirty = false;
    let recovered: Draft | undefined;
    try {
      const key = 'quill:recovery:' + draft.id;
      if (discardRecovery) this.recovery.removeItem(key);
      else {
        const saved = this.recovery.getItem(key);
        if (saved) {
          const parsed = draftSchema.safeParse(JSON.parse(saved));
          if (parsed.success && parsed.data.id === draft.id)
            recovered = parsed.data;
        }
      }
    } catch {
      /* Ignore invalid recovery data. */
    }
    if (recovered) {
      this.dirty = true;
      this.publish({
        draft: recovered,
        phase: recovered.revision === draft.revision ? 'unsaved' : 'error',
        error:
          recovered.revision === draft.revision
            ? undefined
            : 'The saved draft changed while you had unsaved edits. Save a copy or reload the saved version.',
        editRevision: this.state.editRevision + 1,
      });
      if (this.state.phase !== 'error') this.schedule();
    } else
      this.publish({
        draft,
        phase: 'saved',
        error: undefined,
        editRevision: this.state.editRevision + 1,
      });
  }
  edit(patch: Partial<Pick<Draft, 'title' | 'text' | 'settings'>>) {
    if (!this.state.draft) return;
    this.dirty = true;
    this.publish({
      draft: { ...this.state.draft, ...patch },
      phase: this.state.phase === 'error' ? 'error' : 'unsaved',
      editRevision: this.state.editRevision + 1,
    });
    this.backup();
    if (this.state.phase !== 'error') this.schedule();
  }
  private schedule() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void this.flush();
    }, 500);
  }
  async flush(): Promise<boolean> {
    clearTimeout(this.timer);
    if (this.inFlight) {
      await this.inFlight;
      return this.state.phase === 'error' ? false : this.flush();
    }
    if (!this.dirty || !this.state.draft) return true;
    if (this.state.phase === 'error') return false;
    const current = this.state.draft;
    const version = this.state.editRevision;
    this.publish({ phase: 'saving' });
    this.inFlight = (async () => {
      try {
        const saved = await this.save(current);
        if (this.state.draft?.id === current.id) {
          this.dirty = this.state.editRevision !== version;
          this.publish({
            draft: {
              ...this.state.draft,
              revision: saved.revision,
              updatedAt: saved.updatedAt,
            },
            phase: this.dirty ? 'unsaved' : 'saved',
            error: undefined,
          });
          if (this.dirty) this.backup();
          else
            try {
              this.recovery.removeItem('quill:recovery:' + current.id);
            } catch {
              /* Optional browser recovery. */
            }
        }
        return true;
      } catch (e) {
        this.publish({
          phase: 'error',
          error: e instanceof Error ? e.message : 'Draft could not be saved.',
        });
        this.backup();
        return false;
      }
    })();
    const ok = await this.inFlight;
    this.inFlight = undefined;
    return ok && this.dirty ? this.flush() : ok;
  }
  retry() {
    this.publish({ phase: 'unsaved', error: undefined });
    return this.flush();
  }
  dispose() {
    clearTimeout(this.timer);
    this.listeners.clear();
  }
}
