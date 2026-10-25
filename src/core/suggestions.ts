import type {
  EditorSnapshot,
  RephraseMode,
  SuggestionRequest,
  SuggestionEvent,
} from '../shared/contracts';
import type { TextRange } from './sentences';
export type SuggestionState = {
  phase: 'idle' | 'loading' | 'ready' | 'error';
  text: string;
  message?: string;
  /** Set when the suggestion rewrites this range instead of inserting at the cursor. */
  replace?: TextRange;
};
export class SuggestionController {
  state: SuggestionState = { phase: 'idle', text: '' };
  private snapshot?: EditorSnapshot;
  private active?: SuggestionRequest;
  private timer?: ReturnType<typeof setTimeout>;
  constructor(
    private send: (request: SuggestionRequest) => void,
    private cancel: (id: string) => void,
    private changed: (state: SuggestionState) => void,
  ) {}
  private set(state: SuggestionState) {
    this.state = state;
    this.changed(state);
  }
  private start(request: SuggestionRequest) {
    this.active = request;
    const { rephrase } = request;
    this.set(
      rephrase
        ? {
            phase: 'loading',
            text: '',
            replace: { from: rephrase.from, to: rephrase.to },
          }
        : { phase: 'loading', text: '' },
    );
    this.send(request);
  }
  update(snapshot: EditorSnapshot, automatic = true) {
    const same = JSON.stringify(snapshot) === JSON.stringify(this.snapshot);
    if (same) return;
    this.dismiss();
    this.snapshot = snapshot;
    if (
      automatic &&
      snapshot.settings.automatic &&
      (snapshot.text.trim() || snapshot.settings.brief.trim())
    ) {
      this.timer = setTimeout(() => this.request(), 900);
    }
  }
  request(alternative = false) {
    const previous = this.active;
    if (alternative && previous?.rephrase) {
      const { mode, from, to } = previous.rephrase;
      this.rephrase(mode, { from, to }, this.state.text);
      return;
    }
    const s = this.snapshot;
    if (!s || (!s.text.trim() && !s.settings.brief.trim())) return;
    const rejected = alternative ? this.state.text : undefined;
    this.dismiss();
    this.start({ ...s, requestId: crypto.randomUUID(), rejected });
  }
  rephrase(mode: RephraseMode, range: TextRange, rejected?: string) {
    const s = this.snapshot;
    if (!s || range.from >= range.to || range.to > s.text.length) return;
    this.dismiss();
    this.start({
      ...s,
      requestId: crypto.randomUUID(),
      rejected: rejected || undefined,
      rephrase: { mode, ...range },
    });
  }
  receive(event: SuggestionEvent) {
    if (
      !this.active ||
      event.requestId !== this.active.requestId ||
      event.revision !== this.active.revision
    )
      return;
    const replace = this.state.replace;
    if (event.type === 'delta')
      this.set({
        ...this.state,
        phase: 'loading',
        text: this.state.text + event.text,
      });
    if (event.type === 'done') {
      const rewrite = !!this.active.rephrase;
      this.set(
        (rewrite ? event.text.trim() : event.text)
          ? { phase: 'ready', text: event.text, ...(replace && { replace }) }
          : {
              phase: 'error',
              text: '',
              message: rewrite
                ? 'No rewrite returned. Try again.'
                : 'No continuation returned. Try another suggestion.',
            },
      );
    }
    if (event.type === 'error') {
      this.active = undefined;
      this.set({ phase: 'error', text: '', message: event.message });
    }
    if (event.type === 'cancelled') {
      this.active = undefined;
      this.set({ phase: 'idle', text: '' });
    }
  }
  /** Returns the text to insert and the range it replaces (empty for a continuation). */
  accept() {
    if (this.state.phase !== 'ready' || !this.active) return null;
    const { rephrase, cursor } = this.active;
    const value = rephrase
      ? { text: this.state.text.trim(), from: rephrase.from, to: rephrase.to }
      : { text: this.state.text, from: cursor, to: cursor };
    this.active = undefined;
    this.set({ phase: 'idle', text: '' });
    return value;
  }
  dismiss() {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.active) {
      this.cancel(this.active.requestId);
      this.active = undefined;
    }
    this.set({ phase: 'idle', text: '' });
  }
  dispose() {
    this.dismiss();
  }
}
