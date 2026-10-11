import { useEffect, useRef, useState } from 'react';
import {
  SuggestionController,
  type SuggestionState,
} from '../core/suggestions';
import type { SuggestionEvent, SuggestionRequest } from '../shared/contracts';
export function useAssistant() {
  const socket = useRef<WebSocket | null>(null);
  const active = useRef<SuggestionRequest | null>(null);
  const [suggestion, setSuggestion] = useState<SuggestionState>({
    phase: 'idle',
    text: '',
  });
  const [controller] = useState(
    () =>
      new SuggestionController(
        (request) => {
          active.current = request;
          if (socket.current?.readyState === WebSocket.OPEN)
            socket.current.send(JSON.stringify({ type: 'suggest', request }));
          else
            queueMicrotask(() =>
              controller.receive({
                type: 'error',
                requestId: request.requestId,
                revision: request.revision,
                message: 'Connecting to Quill. Try again in a moment.',
              }),
            );
        },
        (id) => {
          if (active.current?.requestId === id) active.current = null;
          if (socket.current?.readyState === WebSocket.OPEN)
            socket.current.send(
              JSON.stringify({ type: 'cancel', requestId: id }),
            );
        },
        setSuggestion,
      ),
  );
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const connect = () => {
      const ws = new WebSocket(
        `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/api/suggestions`,
      );
      socket.current = ws;
      ws.onmessage = (event) => {
        try {
          controller.receive(JSON.parse(event.data) as SuggestionEvent);
        } catch {
          /* Invalid events cannot modify the draft. */
        }
      };
      ws.onclose = () => {
        if (active.current)
          controller.receive({
            type: 'error',
            requestId: active.current.requestId,
            revision: active.current.revision,
            message: 'Connection interrupted. Your draft is safe; try again.',
          });
        if (!stopped) timer = setTimeout(connect, 1500);
      };
      ws.onerror = () => ws.close();
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      controller.dispose();
      socket.current?.close();
    };
  }, [controller]);
  return { controller, suggestion };
}
