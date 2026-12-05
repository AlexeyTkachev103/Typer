import { useEffect, useRef, useState } from 'react';
import type { ConnectionStatus } from '../shared/contracts';
import type {
  ProviderId,
  ProvidersState,
  ProviderUpdate,
} from '../shared/providers';
import { api } from './api';
type Props = {
  connection: ConnectionStatus | null;
  checking: boolean;
  onCheck: () => void;
  /** Called after any change to the active provider or model. */
  onChange: () => void;
};
export function ProviderSettings({
  connection,
  checking,
  onCheck,
  onChange,
}: Props) {
  const [state, setState] = useState<ProvidersState | null>(null);
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const pendingModel = useRef<{ id: ProviderId; model: string } | null>(null);
  const active = state?.providers.find((p) => p.id === state.active);
  const reset = (next: ProvidersState) => {
    const view = next.providers.find((p) => p.id === next.active);
    setBaseUrl(view?.baseUrl ?? '');
    setModel(view?.model ?? '');
    setApiKey('');
    pendingModel.current = null;
  };
  useEffect(() => {
    let current = true;
    void api
      .providers()
      .then((next) => {
        if (!current) return;
        setState(next);
        reset(next);
        if (next.warning) setMessage(next.warning);
      })
      .catch((e) => current && setMessage(e.message));
    return () => {
      current = false;
      // Save a typed model when the panel closes before the field loses focus.
      const pending = pendingModel.current;
      if (pending)
        void api
          .updateProvider(pending.id, { model: pending.model })
          .catch(() => {});
    };
  }, []);
  const update = async (
    id: ProviderId,
    patch: ProviderUpdate,
    recheck: boolean,
  ) => {
    setBusy(true);
    setMessage('');
    try {
      const next = await api.updateProvider(id, patch);
      setState(next);
      onChange();
      if (recheck) onCheck();
      return next;
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Settings were not saved.');
    } finally {
      setBusy(false);
    }
  };
  const commitModel = () => {
    const pending = pendingModel.current;
    pendingModel.current = null;
    if (pending) void update(pending.id, { model: pending.model }, false);
  };
  // Ignore a status that still describes the previously selected provider.
  const current =
    connection &&
    (!state || !connection.provider || connection.provider === state.active)
      ? connection
      : null;
  const models = current?.models ?? [];
  const isCodex = (active?.id ?? connection?.provider ?? 'codex') === 'codex';
  const providerName = active?.name ?? connection?.providerName ?? 'Codex';
  const feedback = checking
    ? {
        kind: 'pending',
        title: 'Checking connection…',
        detail: `Waiting for ${providerName}.`,
      }
    : !current
      ? {
          kind: 'idle',
          title: 'Connection not checked',
          detail: 'Check the connection to see its status.',
        }
      : current.connected
        ? {
            kind: 'success',
            title: 'Connection successful',
            detail: current.message,
          }
        : {
            kind: 'failure',
            title: 'Connection failed',
            detail: current.message,
          };
  return (
    <section className="provider-settings" aria-label="Model provider">
      <h3 className="section-heading">Model provider</h3>
      {state && active && (
        <div className="settings-fields">
          <label>
            Provider
            <select
              value={state.active}
              disabled={busy}
              onChange={(e) =>
                void update(
                  e.target.value as ProviderId,
                  { activate: true },
                  true,
                ).then((next) => next && reset(next))
              }
            >
              {state.providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          {!isCodex && (
            <>
              <label>
                Base URL
                <input
                  type="url"
                  maxLength={500}
                  placeholder="https://example.com/v1"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                />
              </label>
              <label>
                API key
                <input
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={1000}
                  placeholder={
                    active.hasKey
                      ? `Saved ${active.keyHint} · leave blank to keep`
                      : active.keyRequired
                        ? 'Paste your API key'
                        : 'Not required'
                  }
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                />
                <small>
                  Stored only on this computer and never shown again.
                </small>
              </label>
              <div className="provider-actions">
                <button
                  className="primary-button"
                  disabled={busy}
                  onClick={() =>
                    void update(
                      active.id,
                      {
                        baseUrl,
                        model,
                        activate: true,
                        ...(apiKey.trim() ? { apiKey } : {}),
                      },
                      true,
                    ).then((next) => {
                      if (next) {
                        setApiKey('');
                        pendingModel.current = null;
                      }
                    })
                  }
                >
                  Save and connect
                </button>
                {active.hasKey && (
                  <button
                    className="delete-button"
                    disabled={busy}
                    onClick={() =>
                      void update(active.id, { clearKey: true }, true)
                    }
                  >
                    Remove saved key
                  </button>
                )}
              </div>
            </>
          )}
          <label>
            Model
            {isCodex ? (
              <select
                value={model}
                disabled={busy}
                onChange={(e) => {
                  setModel(e.target.value);
                  void update('codex', { model: e.target.value }, false);
                }}
              >
                <option value="">Account default</option>
                {model && !models.some((m) => m.id === model) && (
                  <option value={model}>{model}</option>
                )}
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            ) : (
              <>
                <input
                  list="provider-models"
                  maxLength={200}
                  spellCheck={false}
                  placeholder="Choose or type a model ID"
                  value={model}
                  onChange={(e) => {
                    setModel(e.target.value);
                    pendingModel.current = {
                      id: active.id,
                      model: e.target.value,
                    };
                  }}
                  onBlur={commitModel}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitModel();
                  }}
                />
                <datalist id="provider-models">
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name === m.id ? undefined : m.name}
                    </option>
                  ))}
                </datalist>
              </>
            )}
            <small>Remembered for all drafts and future sessions.</small>
          </label>
        </div>
      )}
      {message && (
        <p className="provider-message" role="alert">
          {message}
        </p>
      )}
      <section className="account-card" aria-label="Connection check">
        <button
          className="secondary-button"
          disabled={checking}
          onClick={onCheck}
        >
          {checking ? 'Checking…' : 'Check connection'}
        </button>
        <div
          className={`connection-feedback ${feedback.kind}`}
          role="status"
          aria-atomic="true"
        >
          <strong>{feedback.title}</strong>
          <p>{feedback.detail}</p>
          {isCodex && feedback.kind === 'failure' && current?.loginRequired && (
            <p>
              Run <code>codex login</code> in your WSL terminal.
            </p>
          )}
        </div>
        {!checking && current?.connected && (
          <small>
            {isCodex
              ? (current.plan ? current.plan.toUpperCase() + ' · ' : '') +
                'Uses your Codex allowance'
              : 'Requests go directly from this computer to ' + providerName}
          </small>
        )}
      </section>
    </section>
  );
}
