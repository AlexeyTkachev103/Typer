import type {
  Draft,
  DraftSummary,
  ConnectionStatus,
} from '../shared/contracts';
export async function request<T>(
  path: string,
  method = 'GET',
  body?: unknown,
): Promise<T> {
  const response = await fetch('/api' + path, {
    method,
    headers:
      body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const value = await response.json().catch(() => ({}));
    throw new Error(
      value.message ??
        'The local service is unavailable. Your edits remain in this browser.',
    );
  }
  return response.status === 204 ? (undefined as T) : response.json();
}
export const api = {
  list: () =>
    request<{ documents: DraftSummary[]; warnings: string[] }>('/documents'),
  get: (id: string) => request<Draft>('/documents/' + id),
  create: (title?: string, text?: string) =>
    request<Draft>('/documents', 'POST', { title, text }),
  save: (draft: Draft) =>
    request<Draft>('/documents/' + draft.id, 'PUT', {
      title: draft.title.trim() || 'Untitled draft',
      text: draft.text,
      settings: draft.settings,
      expectedRevision: draft.revision,
    }),
  delete: (draft: Draft) =>
    request<void>('/documents/' + draft.id, 'DELETE', {
      expectedRevision: draft.revision,
    }),
  status: () => request<ConnectionStatus>('/status'),
};
