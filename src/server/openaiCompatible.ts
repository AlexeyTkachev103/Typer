import { buildPrompt, instructionsFor } from './prompt';
import {
  AppError,
  type ConnectionStatus,
  type ModelOption,
  type SuggestionRequest,
  type WritingProvider,
} from '../shared/contracts';
import type { ProviderId, ProviderPreset } from '../shared/providers';
const MAX_SUGGESTION = 12000;
const NON_CHAT_MODEL =
  /embed|tts|whisper|dall-e|moderation|transcribe|audio|realtime|image|search|^babbage|^davinci/i;
export type OpenAICompatibleOptions = {
  id: ProviderId;
  preset: ProviderPreset;
  baseUrl: string;
  apiKey?: string;
  model: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  statusTimeoutMs?: number;
};
/** Removes a leading <think>…</think> block that some local reasoning models stream as text. */
function thinkFilter() {
  let state: 'start' | 'thinking' | 'text' = 'start';
  let pending = '';
  return {
    push(piece: string) {
      if (state === 'text') return piece;
      pending += piece;
      if (state === 'start') {
        const head = pending.trimStart();
        if ('<think>'.startsWith(head)) return '';
        if (!head.startsWith('<think>')) {
          state = 'text';
          const out = pending;
          pending = '';
          return out;
        }
        state = 'thinking';
      }
      const end = pending.indexOf('</think>');
      if (end < 0) return '';
      const out = pending.slice(end + 8).replace(/^\n+/, '');
      state = 'text';
      pending = '';
      return out;
    },
    flush() {
      const out = state === 'start' ? pending : '';
      pending = '';
      return out;
    },
  };
}
export class OpenAICompatibleProvider implements WritingProvider {
  private fetcher: typeof fetch;
  constructor(private options: OpenAICompatibleOptions) {
    this.fetcher = options.fetch ?? fetch;
  }
  private get name() {
    return this.options.preset.name;
  }
  private redact(text: string) {
    const key = this.options.apiKey;
    return (key ? text.split(key).join('[key]') : text).slice(0, 200);
  }
  private authHeaders(native = false): Record<string, string> {
    const key = this.options.apiKey;
    if (!key) return {};
    return native && this.options.preset.modelsAuth === 'x-api-key'
      ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' }
      : { Authorization: 'Bearer ' + key };
  }
  private async failure(response: Response): Promise<AppError> {
    let detail = '';
    try {
      const body = JSON.parse(await response.text());
      detail = String(body?.error?.message ?? body?.message ?? '');
    } catch {
      /* Error bodies are optional. */
    }
    const s = response.status;
    const name = this.name;
    if (s === 401 || s === 403)
      return new AppError(
        `${name} rejected the API key. Update it in Writing settings.`,
        s,
      );
    if (s === 402)
      return new AppError(
        `${name} reports insufficient credits for this request.`,
        s,
      );
    if (s === 404)
      return new AppError(
        `${name} could not find this model or endpoint. Check the base URL and model in Writing settings.`,
        s,
      );
    if (s === 408 || s === 504)
      return new AppError(
        `${name} timed out. Your draft is safe; try another suggestion.`,
        504,
      );
    if (s === 429)
      return new AppError(
        `${name} rate limit or quota reached. Try again later.`,
        s,
      );
    if (s >= 500)
      return new AppError(
        `${name} is temporarily unavailable. Try again in a moment.`,
        502,
      );
    detail = this.redact(detail);
    return new AppError(
      `${name} rejected the request${detail ? ': ' + detail : '.'}`,
      400,
    );
  }
  private async send(path: string, init: RequestInit, signal: AbortSignal) {
    const { baseUrl, preset, apiKey } = this.options;
    if (!baseUrl)
      throw new AppError(
        `Enter a base URL for ${this.name} in Writing settings.`,
        400,
      );
    if (preset.keyRequired && !apiKey)
      throw new AppError(
        `Add your ${this.name} API key in Writing settings.`,
        401,
      );
    let response: Response;
    try {
      response = await this.fetcher(baseUrl + path, { ...init, signal });
    } catch (e) {
      if (signal.aborted) throw e;
      throw new AppError(
        `${this.name} is not reachable at ${new URL(baseUrl).origin}.` +
          (this.options.id === 'ollama'
            ? ' Start it with ollama serve.'
            : preset.local
              ? ` Start the ${this.name} server.`
              : ''),
        503,
      );
    }
    if (!response.ok) throw await this.failure(response);
    return response;
  }
  async status(): Promise<ConnectionStatus> {
    const signal = AbortSignal.timeout(this.options.statusTimeoutMs ?? 15000);
    const { id, preset } = this.options;
    try {
      if (preset.keyCheckPath)
        await this.send(
          preset.keyCheckPath,
          { headers: this.authHeaders() },
          signal,
        );
      let body: any;
      try {
        const response = await this.send(
          '/models',
          { headers: this.authHeaders(true) },
          signal,
        );
        body = await response.json();
      } catch (e) {
        if (e instanceof AppError && e.statusCode === 404) {
          if (id === 'ollama')
            throw new AppError(
              'Ollama could not list models. Check that the base URL ends in /v1.',
              404,
            );
          return {
            connected: true,
            message: `Connected to ${this.name}. It does not list models; type a model ID.`,
            models: [],
          };
        }
        throw e;
      }
      if (id === 'ollama' && !Array.isArray(body?.data))
        throw new AppError(
          'Ollama returned an unexpected model list. Check the base URL.',
          502,
        );
      const list: any[] = Array.isArray(body?.data) ? body.data : [];
      const models: ModelOption[] = list
        .filter((m) => typeof m?.id === 'string')
        .filter((m) => !preset.chatOnly || !NON_CHAT_MODEL.test(m.id))
        .slice(0, 1000)
        .map((m) => ({
          id: m.id,
          name:
            typeof m.name === 'string'
              ? m.name
              : typeof m.display_name === 'string'
                ? m.display_name
                : m.id,
          isDefault: false,
          efforts: [],
        }));
      return {
        connected: true,
        message:
          id === 'ollama' && models.length === 0
            ? 'No models found. Pull a model in Ollama, then select Load models.'
            : preset.publicModels
              ? `Connected to ${this.name}. Your API key is checked with the first suggestion.`
              : `Connected to ${this.name}`,
        models,
      };
    } catch (e) {
      return {
        connected: false,
        message:
          e instanceof AppError
            ? e.message
            : signal.aborted
              ? `${this.name} did not respond in time.`
              : `${this.name} could not be reached.`,
        models: [],
      };
    }
  }
  async generate(
    request: SuggestionRequest,
    signal: AbortSignal,
    onDelta: (text: string) => void,
  ): Promise<string> {
    const model = this.options.model.trim();
    if (!model)
      throw new AppError(
        `Choose a model for ${this.name} in Writing settings.`,
        400,
      );
    signal.throwIfAborted();
    const timeout = AbortSignal.timeout(this.options.timeoutMs ?? 60000);
    const combined = AbortSignal.any([signal, timeout]);
    try {
      const response = await this.send(
        '/chat/completions',
        {
          method: 'POST',
          headers: {
            ...this.authHeaders(),
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
          },
          body: JSON.stringify({
            model,
            stream: true,
            messages: [
              { role: 'system', content: instructionsFor(request) },
              { role: 'user', content: buildPrompt(request) },
            ],
          }),
        },
        combined,
      );
      const text = await this.read(response, onDelta);
      if (!text.trim())
        throw new AppError(
          `${this.name} returned no text. Try another suggestion or model.`,
          502,
        );
      return text;
    } catch (e) {
      if (signal.aborted)
        throw new DOMException('Suggestion cancelled.', 'AbortError');
      if (timeout.aborted)
        throw new AppError(
          `${this.name} timed out. Your draft is safe; try another suggestion.`,
          504,
        );
      if (e instanceof AppError) throw e;
      throw new AppError(
        `${this.name} could not complete this suggestion. Your draft is safe; try again.`,
        502,
      );
    }
  }
  private async read(response: Response, onDelta: (text: string) => void) {
    if (!response.body) return '';
    const reader = response.body
      .pipeThrough(new TextDecoderStream())
      .getReader();
    const filter = thinkFilter();
    let buffer = '';
    let text = '';
    const emit = (piece: string) => {
      if (!piece) return;
      if (text.length + piece.length > MAX_SUGGESTION)
        throw new AppError('The suggestion was too long. Please try again.');
      text += piece;
      onDelta(piece);
    };
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        let newline: number;
        while ((newline = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, newline).replace(/\r$/, '');
          buffer = buffer.slice(newline + 1);
          // Comment lines (": keep-alive") and other SSE fields carry no text.
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (data === '[DONE]') {
            emit(filter.flush());
            return text;
          }
          let chunk: any;
          try {
            chunk = JSON.parse(data);
          } catch {
            throw new AppError(
              `${this.name} returned an unreadable response.`,
              502,
            );
          }
          if (chunk?.error)
            throw new AppError(
              `${this.name} stopped: ${this.redact(String(chunk.error.message ?? 'unknown error'))}`,
              502,
            );
          const piece = chunk?.choices?.[0]?.delta?.content;
          if (typeof piece === 'string') emit(filter.push(piece));
        }
      }
      emit(filter.flush());
      return text;
    } finally {
      void reader.cancel().catch(() => {});
    }
  }
  async close() {}
}
