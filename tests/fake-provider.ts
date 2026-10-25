import { setTimeout } from 'node:timers/promises';
import type {
  WritingProvider,
  SuggestionRequest,
  ConnectionStatus,
} from '../src/shared/contracts';
export class FakeProvider implements WritingProvider {
  async status(): Promise<ConnectionStatus> {
    return {
      connected: true,
      message: 'Test connection',
      plan: 'test',
      models: [
        { id: 'test', name: 'Test model', isDefault: true, efforts: ['low'] },
      ],
    };
  }
  async generate(
    r: SuggestionRequest,
    signal: AbortSignal,
    onDelta: (s: string) => void,
  ) {
    const text = r.rephrase
      ? r.rejected
        ? `Another ${r.rephrase.mode} rewrite of the passage.`
        : `A ${r.rephrase.mode} rewrite of the passage.`
      : r.rejected
        ? ' A different approach makes the argument clearer. This alternative connects the ideas.'
        : ' This continuation develops the idea. It adds a clear next step.';
    await setTimeout(180, undefined, { signal });
    onDelta(text.slice(0, 24));
    await setTimeout(140, undefined, { signal });
    onDelta(text.slice(24));
    return text;
  }
  async close() {}
}
