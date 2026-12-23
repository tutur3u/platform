import { pageAgain } from '../chat-page/again';
import { pageSchema } from '../chat-page/schema';
import { trackActivity } from '../chat/activity';
import { z } from 'zod';
import type { AuditInput } from '../audit/store';
import { type ChatStore, scopeSchema } from '../chat/store';
import type { ChatChanges } from '../chat-changes/service';
import type { ChatStreamEvent } from '../chat/types';
import { LumenError } from '../errors';
import { generationErrorCode } from '../generate/ai-logging';
import type { GenerationService } from '../generate/service';
import { STUDIO_LIMITS } from '../studio/types';
import type { QuestionPictures } from '../chat-files/pictures';
import type { Route } from './router';

/** The chat as the page shows it: what it may read, its memories and skill, and its last message. */
export const observedSchema = z.strictObject({
  scope: scopeSchema,
  studio: z.array(z.strictObject({ id: z.uuid(), updatedAt: z.int() })).max(STUDIO_LIMITS.recall + 1),
  latest: z.strictObject({ id: z.uuid(), createdAt: z.int() }).nullable(),
});

const sendSchema = z.object({
  question: z.string().trim().min(1).max(2_000),
  provider: z.string().min(1).max(120),
  model: z.string().min(1).max(200),
  /** What Ask was set to when the question was sent, which can be a while before it arrives here. */
  chosen: z.strictObject({ provider: z.string().max(120).nullable(), model: z.string().max(200).nullable(), follows: z.boolean().optional() }).optional(),
  locale: z.string().optional(),
  thinking: z.enum(['standard', 'summary', 'research']).default('standard'),
  replace: z.string().uuid().optional(),
  /** The page behind the small window: ids and filter values. */
  page: pageSchema.optional(),
  /** Who gets the pictures among the files, as it stood above Send. Not kept, so asking again never sends them by itself. */
  pictures: z.strictObject({ provider: z.string().min(1).max(120), model: z.string().min(1).max(200), place: z.enum(['device', 'network', 'cloud']) }).optional(),
  /** Whether every word was typed. The card for a text that was pasted, dictated or filled in says so. */
  typed: z.boolean().optional(),
  observed: observedSchema,
});

export function chatRoutes(store: ChatStore, generation: GenerationService, audit?: (event: AuditInput) => void, changes?: Pick<ChatChanges, 'sending' | 'answered'>, from?: Pick<QuestionPictures, 'load'>): Route[] {
  const active = new Set<string>();
  const free = (id: string) => {
    if (active.has(id)) throw new LumenError('generation_busy', 409);
  };
  return [
    { method: 'GET', path: '/api/chat', handle: ({ query }) => store.list(query.get('q') ?? '') },
    {
      method: 'POST', path: '/api/chat/open', bodyLimit: 512,
      handle: ({ body }) => {
        const input = z.strictObject({ resume: z.boolean(), last: z.uuid().nullable(), blank: z.uuid().nullable() }).safeParse(body);
        if (!input.success) throw new LumenError('invalid_request');
        const { resume, last, blank } = input.data;
        return store.openChat(resume, last, blank);
      },
    },
    { method: 'POST', path: '/api/chat', handle: ({ body }) => store.create(body) },
    { method: 'GET', path: '/api/chat/:id/scope-titles', handle: ({ params }) => store.scopeTitles(params.id!) },
    { method: 'GET', path: '/api/chat/:id', handle: ({ params }) => store.detail(params.id!) },
    {
      method: 'GET', path: '/api/chat/:id/selection',
      handle: ({ params, query }) => store.selection(params.id!, query.get('revision')),
    },
    { method: 'PATCH', path: '/api/chat/:id', handle: ({ params, body }) => { free(params.id!); return store.update(params.id!, body); } },
    { method: 'PUT', path: '/api/chat/:id/turns/:turn/shown', bodyLimit: 512, handle: ({ params, body }) => store.show(params.id!, params.turn!, body) },
    {
      method: 'POST', path: '/api/chat/:id/copy', bodyLimit: 512,
      handle: ({ params, body }) => {
        const input = z.strictObject({ id: z.uuid(), createdAt: z.int() }).safeParse(body);
        if (!input.success) throw new LumenError('invalid_request');
        return store.copy(params.id!, input.data);
      },
    },
    // A late navigation cleanup must never delete a completed conversation.
    { method: 'DELETE', path: '/api/chat/:id/draft', handle: ({ params }) => store.discardDraft(params.id!) },
    { method: 'DELETE', path: '/api/chat/:id', handle: ({ params }) => { free(params.id!); return store.remove(params.id!); } },
    {
      method: 'POST', path: '/api/chat/:id/send',
      handle: ({ params, body, signal }) => {
        const input = sendSchema.safeParse(body);
        if (!input.success) throw new LumenError('invalid_request');
        const id = params.id!;
        free(id);
        const { turns, observed, erasures } = store.forSend(id, input.data.observed);
        const { replace, question, provider, model, chosen, locale, pictures: told } = input.data;
        const index = replace ? turns.findIndex((turn) => turn.id === replace) : turns.length;
        if (index < 0) throw new LumenError('chat_stale', 409);
        if (index >= 300) throw new LumenError('chat_limit', 409);
        const { page, after } = pageAgain(input.data.page, question, turns[index]);
        const learningMode = store.learningMode();
        const sent = changes?.sending(input.data.typed === true, chosen, locale === 'vi');
        active.add(id);
        const transport = new AbortController();
        const runSignal = signal ? AbortSignal.any([signal, transport.signal]) : transport.signal;
        const encoder = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          async start(controller) {
            const send = (event: ChatStreamEvent | { type: 'error'; code: string }) => {
              if (!runSignal.aborted) controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
            };
            try {
              const trace = trackActivity(input.data.thinking, (step) => send({ type: 'step', step }),
                (text, kind) => send({ type: 'thinking', text, kind }), Date.now, (now) => send({ type: 'now', ...now }));
              const result = await generation.ask({
                trace,
                provider, model, chosen, question, locale, turns: turns.slice(0, index), threadId: id,
                observed, page, ...(told && from && { pictures: (asked, stop) => from.load(page, told, asked, stop) }),
                onStart: () => send({ type: 'read' }),
                onDelta: (text) => send({ type: 'delta', text }),
              }, runSignal);
              runSignal.throwIfAborted();
              if (!result.answer.trim()) throw new LumenError('generation_empty', 502);
              trace.activity.page = after(trace.activity.page);
              trace.mark('citations', result.sources.length);
              trace.mark('complete');
              const detail = store.append(id, { question, provider, model, ...result, activity: trace.activity },
                { observed, replace, erasures }, learningMode);
              audit?.({ actor: 'model', action: 'chat.answer', entity: id, beforeRef: replace,
                afterRef: detail.turns.at(-1)?.id, outcome: 'accepted' });
              if (sent) changes?.answered(id, detail.turns.at(-1), sent, replace);
              send({ type: 'done', detail });
            } catch (error) {
              const code = runSignal.aborted ? 'cancelled' : generationErrorCode(error);
              audit?.({ actor: 'model', action: 'chat.answer', entity: id, beforeRef: replace, outcome: code });
              send({ type: 'error', code });
            } finally {
              active.delete(id);
              if (!transport.signal.aborted) controller.close();
            }
          },
          cancel: () => transport.abort(),
        });
        return new Response(stream, { headers: { 'content-type': 'application/x-ndjson' } });
      },
    },
  ];
}
