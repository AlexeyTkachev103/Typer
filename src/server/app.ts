import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import { z } from 'zod';
import { DocumentStore } from './store';
import { publicError } from './codex';
import type { ProviderConfigStore } from './providerConfig';
import {
  AppError,
  defaultSettings,
  suggestionRequestSchema,
  updateDraftSchema,
  type WritingProvider,
  type SuggestionEvent,
} from '../shared/contracts';
import { providerIdSchema } from '../shared/providers';
import { synonymizerInputSchema } from '../shared/synonyms';
import { parseSynonymGroups } from './synonymizer';
export type AppOptions = {
  dataDir: string;
  provider: WritingProvider;
  providers?: ProviderConfigStore;
  allowedOrigins: string[];
  staticDir?: string;
};
export async function createApp(options: AppOptions) {
  const app = Fastify({ logger: false, bodyLimit: 1024 * 1024 });
  const store = new DocumentStore(options.dataDir);
  await store.init();
  const allowedHosts = new Set(
    options.allowedOrigins.map((origin) => new URL(origin).host),
  );
  app.addHook('onRequest', async (req, reply) => {
    if (!allowedHosts.has(req.headers.host ?? ''))
      return reply.code(403).send({ message: 'Only local access is allowed.' });
    const origin = req.headers.origin;
    if (origin && !options.allowedOrigins.includes(origin))
      return reply
        .code(403)
        .send({ message: 'Request origin is not allowed.' });
    if (
      req.url.startsWith('/api/') &&
      (!['GET', 'HEAD'].includes(req.method) ||
        req.headers.upgrade === 'websocket') &&
      !origin
    )
      return reply
        .code(403)
        .send({ message: 'A local browser origin is required.' });
  });
  app.addHook('onSend', async (_req, reply, payload) => {
    reply
      .header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'no-referrer')
      .header('X-Frame-Options', 'DENY');
    reply.header(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws://localhost:* ws://127.0.0.1:*; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'",
    );
    if (_req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
    return payload;
  });
  app.setErrorHandler((error, req, reply) => {
    if (error instanceof z.ZodError)
      return reply.code(400).send({
        message: 'Invalid input. Check the text length and required fields.',
      });
    const safe = error as { statusCode?: number; message?: string };
    const code = typeof safe.statusCode === 'number' ? safe.statusCode : 500;
    reply.code(code).send({
      message:
        code < 500 || error instanceof AppError
          ? safe.message
          : 'The request could not be completed. Your saved files have been preserved.',
    });
  });
  app.get('/api/health', async () => ({ ok: true }));
  app.get('/api/status', async () => options.provider.status());
  const providers = options.providers;
  if (providers) {
    app.get('/api/providers', async () => providers.view());
    app.put<{ Params: { id: string } }>('/api/providers/:id', async (req) => {
      const id = providerIdSchema.safeParse(req.params.id);
      if (!id.success) throw new AppError('Unknown model provider.', 400);
      return providers.update(id.data, req.body ?? {});
    });
  }
  app.get('/api/documents', async () => ({
    documents: await store.list(),
    warnings: store.warnings,
  }));
  app.post('/api/documents', async (req, reply) => {
    const body = z
      .object({
        title: z.string().min(1).max(180).optional(),
        text: z.string().max(160000).optional(),
      })
      .parse(req.body ?? {});
    return reply.code(201).send(await store.create(body.title, body.text));
  });
  app.get<{ Params: { id: string } }>('/api/documents/:id', async (req) =>
    store.get(req.params.id),
  );
  app.put<{ Params: { id: string } }>('/api/documents/:id', async (req) =>
    store.update(req.params.id, updateDraftSchema.parse(req.body)),
  );
  app.delete<{ Params: { id: string } }>(
    '/api/documents/:id',
    async (req, reply) => {
      const { expectedRevision } = z
        .object({ expectedRevision: z.number().int().nonnegative() })
        .parse(req.body);
      await store.delete(req.params.id, expectedRevision);
      return reply.code(204).send();
    },
  );
  app.post('/api/synonyms', async (req, reply) => {
    const input = synonymizerInputSchema.parse(req.body);
    const controller = new AbortController();
    const disconnect = () => controller.abort();
    reply.raw.once('close', disconnect);
    try {
      const answer = await options.provider.generate(
        { kind: 'synonymizer', input, settings: defaultSettings },
        controller.signal,
        () => {},
      );
      return { groups: parseSynonymGroups(input, answer) };
    } catch (error) {
      if (controller.signal.aborted) return reply;
      return reply
        .code(error instanceof AppError ? error.statusCode : 502)
        .send({ message: publicError(error) });
    } finally {
      reply.raw.off('close', disconnect);
    }
  });
  await app.register(websocket, { options: { maxPayload: 1024 * 1024 } });
  app.get('/api/suggestions', { websocket: true }, (socket) => {
    let active: { id: string; controller: AbortController } | undefined;
    const send = (event: SuggestionEvent) => {
      if (socket.readyState === 1) socket.send(JSON.stringify(event));
    };
    socket.on('message', (raw) => {
      let message: any;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        socket.close(1008, 'Invalid message');
        return;
      }
      if (message.type === 'cancel') {
        if (active && active.id === message.requestId)
          active.controller.abort();
        return;
      }
      if (message.type !== 'suggest') {
        socket.close(1008, 'Unknown operation');
        return;
      }
      const parsed = suggestionRequestSchema.safeParse(message.request);
      if (!parsed.success) {
        socket.close(1008, 'Invalid suggestion request');
        return;
      }
      const request = parsed.data;
      active?.controller.abort();
      const controller = new AbortController();
      active = { id: request.requestId, controller };
      const identity = {
        requestId: request.requestId,
        revision: request.revision,
      };
      void options.provider
        .generate(request, controller.signal, (text) => {
          if (!controller.signal.aborted)
            send({ ...identity, type: 'delta', text });
        })
        .then((text) => {
          if (!controller.signal.aborted)
            send({ ...identity, type: 'done', text });
        })
        .catch((e) => {
          if (controller.signal.aborted)
            send({ ...identity, type: 'cancelled' });
          else send({ ...identity, type: 'error', message: publicError(e) });
        })
        .finally(() => {
          if (active?.controller === controller) active = undefined;
        });
    });
    socket.on('close', () => active?.controller.abort());
    socket.on('error', () => active?.controller.abort());
  });
  if (options.staticDir) {
    await app.register(fastifyStatic, {
      root: options.staticDir,
      wildcard: false,
    });
    app.setNotFoundHandler((req, reply) =>
      req.url.startsWith('/api/')
        ? reply.code(404).send({ message: 'Not found.' })
        : reply.sendFile('index.html'),
    );
  }
  app.addHook('onClose', async () => {
    await options.provider.close();
  });
  return app;
}
