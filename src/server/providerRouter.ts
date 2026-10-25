import { OpenAICompatibleProvider } from './openaiCompatible';
import type { ProviderConfigStore, ActiveProvider } from './providerConfig';
import type {
  ConnectionStatus,
  SuggestionRequest,
  WritingProvider,
} from '../shared/contracts';
/** Sends each request to the provider selected in settings. It never falls back to another provider. */
export class ProviderRouter implements WritingProvider {
  private codexActive = false;
  constructor(
    private codex: WritingProvider,
    private config: ProviderConfigStore,
    private fetcher: typeof fetch = fetch,
  ) {}
  private async target(): Promise<[ActiveProvider, WritingProvider]> {
    const active = await this.config.active();
    if (active.preset.kind === 'codex') {
      this.codexActive = true;
      return [active, this.codex];
    }
    if (this.codexActive) {
      // Release the Codex child process while another provider is in use.
      this.codexActive = false;
      await this.codex.close();
    }
    return [
      active,
      new OpenAICompatibleProvider({ ...active, fetch: this.fetcher }),
    ];
  }
  async status(): Promise<ConnectionStatus> {
    const [active, provider] = await this.target();
    return {
      ...(await provider.status()),
      provider: active.id,
      providerName: active.preset.name,
    };
  }
  async generate(
    request: SuggestionRequest,
    signal: AbortSignal,
    onDelta: (text: string) => void,
  ): Promise<string> {
    const [active, provider] = await this.target();
    // The global selection replaces the legacy per-draft model.
    const routed =
      active.preset.kind === 'codex'
        ? { ...request, settings: { ...request.settings, model: active.model } }
        : request;
    return provider.generate(routed, signal, onDelta);
  }
  async close() {
    await this.codex.close();
  }
}
