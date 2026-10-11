import type {
  EditorSnapshot,
  SuggestionRequest,
  SuggestionEvent,
} from '../shared/contracts';
export type SuggestionState = {
  phase: 'idle' | 'loading' | 'ready' | 'error';
  text: string;
  message?: string;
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
    const s = this.snapshot;
    if (!s || (!s.text.trim() && !s.settings.brief.trim())) return;
    const rejected = alternative ? this.state.text : undefined;
    this.dismiss();
    const request = { ...s, requestId: crypto.randomUUID(), rejected };
    this.active = request;
    this.set({ phase: 'loading', text: '' });
    this.send(request);
  }
  receive(event: SuggestionEvent) {
    if (
      !this.active ||
      event.requestId !== this.active.requestId ||
      event.revision !== this.active.revision
    )
      return;
    if (event.type === 'delta')
      this.set({ phase: 'loading', text: this.state.text + event.text });
    if (event.type === 'done') {
      this.set(
        event.text
          ? { phase: 'ready', text: event.text }
          : {
              phase: 'error',
              text: '',
              message: 'No continuation returned. Try another suggestion.',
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
  accept() {
    if (this.state.phase !== 'ready' || !this.active) return null;
    const value = { text: this.state.text, cursor: this.active.cursor };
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
