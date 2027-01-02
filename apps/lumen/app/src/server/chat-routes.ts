import { pageAgain } from '../chat-page/again';
import { pageSchema } from '../chat-page/schema';
import { checkPicks, picksSchema } from '../chat-asks/check';
import { cardOf } from '../chat-asks/types';
import { answeredText, writtenIn } from '../chat-asks/words';
import { tagsSchema } from '../chat-tags/schema';
import { trackActivity } from '../chat/activity';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AuditInput } from '../audit/store';
import { type ChatStore, onlyNamed, scopeSchema } from '../chat/store';
import type { DayCount } from '../chat/new-title';
import type { ChatChanges } from '../chat-changes/service';
import { AnswerRuns } from '../chat/runs';
import { LumenError } from '../errors';
import { generationErrorCode } from '../generate/ai-logging';
import type { GenerationService } from '../generate/service';
import { LOCALES } from '../generate/types';
import { redactStoredText } from '../secrets/redact';
import { STUDIO_LIMITS } from '../studio/types';
import { SWITCHES } from '../switches';
import { NoAnswer, noAnswer } from '../usage/no-answer';
import type { QuestionPictures } from '../chat-files/pictures';
import { FILE_LIMITS } from '../chat-files/types';
import type { Route } from './router';

/** The chat as the page shows it: what it may read, its memories and skill, and its last message. */
export const observedSchema = z.strictObject({
  scope: scopeSchema,
  linked: z.boolean().optional(),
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
  /** The page is what the person opened this chat about. It is not sent without it. `false`: asked again without what it was about before. */
  tagged: z.boolean().optional(),
  /** What the person tagged with @: ids, and where they stand in the question. */
  tags: tagsSchema.optional(),
  /** Who gets the pictures among the files, as it stood above Send, and which files these are. Without a model only words go. Not kept, so asking again never sends them by itself. */
  pictures: z.strictObject({ provider: z.string().min(1).max(120).optional(), model: z.string().min(1).max(200).optional(), place: z.enum(['device', 'network', 'cloud']).optional(), whole: z.array(z.string().min(1).max(100)).max(FILE_LIMITS.files).optional(),
    originals: z.record(z.string().min(1).max(100), z.string().min(1).max(100)).refine((all) => Object.keys(all).length <= FILE_LIMITS.files).optional() }).optional(),
  /** Whether every word was typed. The card for a text that was pasted, dictated or filled in says so. */
  typed: z.boolean().optional(),
  /** Some of the words were dictated. They count as the person's own for a change, but not for what leaves to the web. */
  dictated: z.boolean().optional(),
  /** What was chosen on the card of the message before. The question says the same in words. */
  answers: picksSchema.optional(),
  /** Whether the page shows a short first message while the answer is written. That is one more request. A question with anything tagged has none: it goes with all of it or not at all, and that is only known once the answer is asked for. An answer to a card has none either: most of it is a model's words. */
  opening: z.boolean().optional(),
  observed: observedSchema,
  /** Names this try, so that it can be stopped and watched again. */
  run: z.uuid().optional(),
  /** The record these words were saved as before. Kept only while the answer is written. */
  record: z.string().min(1).max(160).optional(),
});
const warmSchema = z.strictObject({ provider: z.string().min(1).max(120), model: z.string().min(1).max(200) });
const runSchema = z.strictObject({ run: z.uuid().optional() });

export function chatRoutes(store: ChatStore, generation: GenerationService, audit?: (event: AuditInput) => void, changes?: Pick<ChatChanges, 'sending' | 'answered'>, from?: Pick<QuestionPictures, 'holds' | 'load'>,
  runs = new AnswerRuns(store.erasures, store.exists), day?: DayCount): Route[] {
  const free = (id: string) => {
    if (runs.active(id)) throw new LumenError('generation_busy', 409);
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
    { method: 'PATCH', path: '/api/chat/:id', handle: ({ params, body }) => {
      // Whether linked records go along can change at any time, like a name or a pin. A question on its way loses its yes by that, and never gets one.
      const { linked: _, ...rest } = Object(body) as Record<string, unknown>;
      if (!onlyNamed(rest)) free(params.id!);
      return store.update(params.id!, body);
    } },
    { method: 'PUT', path: '/api/chat/:id/turns/:turn/shown', bodyLimit: 512, handle: ({ params, body }) => store.show(params.id!, params.turn!, body) },
    {
      method: 'POST', path: '/api/chat/:id/copy', bodyLimit: 512,
      handle: ({ params, body }) => {
        const input = z.strictObject({ id: z.uuid(), createdAt: z.int() }).safeParse(body);
        if (!input.success) throw new LumenError('invalid_request');
        return store.copy(params.id!, input.data);
      },
    },
    {
      method: 'POST', path: '/api/chat/:id/title', bodyLimit: 512,
      handle: ({ params, body, signal }) => {
        // The model the window shows: the chat goes to that one or to none.
        const input = z.strictObject({ locale: z.enum(LOCALES), provider: z.string().max(120).nullable(), model: z.string().max(200).nullable() }).safeParse(body);
        if (!input.success) throw new LumenError('invalid_request');
        free(params.id!);
        const { locale, ...shown } = input.data;
        return store.newTitle(generation, params.id!, shown, locale, signal, day);
      },
    },
    {
      // A chat was opened or its model chosen. The page never waits for this.
      method: 'POST', path: '/api/chat/warm', bodyLimit: 512,
      handle: async ({ body }) => {
        const input = warmSchema.safeParse(body);
        if (!input.success) throw new LumenError('invalid_request');
        return { warm: await generation.warm(input.data.provider, input.data.model) };
      },
    },
    // A late navigation cleanup must never delete a completed conversation.
    { method: 'DELETE', path: '/api/chat/:id/draft', handle: ({ params }) => runs.holds(params.id!) ? { ok: true } : store.discardDraft(params.id!) },
    { method: 'DELETE', path: '/api/chat/:id', handle: ({ params }) => { runs.drop(params.id!); return store.remove(params.id!); } },
    // What Lumen is writing, and what ended while nobody looked. Neither asks a model.
    { method: 'GET', path: '/api/answers', handle: () => runs.list() },
    {
      method: 'GET', path: '/api/chat/:id/answer',
      handle: ({ params, query }) => {
        const answer = runs.join(params.id!, query.get('run'), () => store.detail(params.id!));
        if (!answer) throw new LumenError('not_found', 404);
        return answer;
      },
    },
    ...(['stop', 'seen'] as const).map((what): Route => ({
      method: 'POST', path: `/api/chat/:id/${what}`, bodyLimit: 512,
      handle: ({ params, body }) => {
        const input = runSchema.safeParse(body);
        if (!input.success) throw new LumenError('invalid_request');
        if (what === 'stop') runs.stop(params.id!, input.data.run);
        else runs.seen(params.id!);
        return { ok: true };
      },
    })),
    {
      method: 'POST', path: '/api/chat/:id/kept', bodyLimit: 2 * 1_024 * 1_024,
      handle: ({ params, body }) => { free(params.id!); return store.keepAnswer(params.id!, body); },
    },
    {
      method: 'POST', path: '/api/chat/:id/send',
      // Not tied to the request: the page can be left, reloaded or closed, and the answer is still written and stored.
      handle: ({ params, body }) => {
        const input = sendSchema.safeParse(body);
        if (!input.success) throw new LumenError('invalid_request');
        const id = params.id!;
        free(id);
        const { turns, cards, observed, linked, erasures } = store.forSend(id, input.data.observed);
        const { replace, question, provider, model, chosen, locale, pictures: told } = input.data;
        const index = replace ? turns.findIndex((turn) => turn.id === replace) : turns.length;
        if (index < 0) throw new LumenError('chat_stale', 409);
        if (index >= 300) throw new LumenError('chat_limit', 409);
        const { page, tagged, after } = pageAgain(input.data, question, turns[index]);
        const came = Date.now();
        // The same message asked again keeps what it says about the card.
        const asks = turns[index - 1] && cards.has(turns[index - 1]!.id) ? turns[index - 1] : undefined;
        const again = turns[index]?.question === redactStoredText(question) ? turns[index]?.activity?.answers : undefined;
        const answers = again ?? (input.data.answers && checkPicks(input.data.answers, asks, question));
        // The message quotes the card, so it goes to no model once the card does not.
        if (answers && !asks) throw new LumenError('chat_ask_closed', 409);
        const names = answers && answeredText(cardOf(asks?.activity?.ask)!, answers, locale === 'vi' ? 'vi' : 'en');
        const written = answers && writtenIn({ question, activity: { answers } });
        // Before anything of the question leaves.
        if (told) from?.holds(page, told);
        const tags = store.tagsAgain(input.data.tags, question, turns[index], observed.scope);
        // An answer to a card is only what was chosen or written on it. Nothing tagged goes along, whoever sends it.
        if (answers && (tagged || tags?.length)) throw new LumenError('invalid_request');
        const learningMode = store.learningMode();
        // For the web only what was typed counts: no dictation and no words of a card. The same words asked again keep what is stored about them.
        const typed = !answers && ((input.data.typed === true && !input.data.dictated) || (turns[index]?.question === redactStoredText(question) && turns[index]?.activity?.typed === true));
        const sent = changes?.sending(input.data.typed === true && !answers, chosen, locale === 'vi', linked);
        return runs.start({
          chat: id, run: input.data.run ?? randomUUID(), local: generation.describe(provider)?.local ?? false, question, provider, model, mode: input.data.thinking,
          replace, latest: observed.latest, draft: !turns.length, record: input.data.record, untagged: input.data.tagged === false || undefined, answers,
          erasures, along: () => store.sentAlong(page, tagged, tags, came),
        }, async (signal, send) => {
          try {
            const before = store.afterWait(id, observed, erasures, answers && asks!.id);
            if (index !== (replace ? before.findIndex((turn) => turn.id === replace) : before.length)) throw new LumenError('chat_stale', 409);
            const trace = trackActivity(input.data.thinking, (step) => send({ type: 'step', step }),
              (text, kind) => send({ type: 'thinking', text, kind }), Date.now, (now) => send({ type: 'now', ...now }));
            const result = await generation.ask({
              trace,
              provider, model, chosen, question, typed, names, written, locale, turns: before.slice(0, index), threadId: id,
              observed, linked, page, tagged, tags, ...(told && from && { pictures: (asked, stop) => from.load(page, told, asked, stop) }),
              onStart: () => send({ type: 'read' }),
              onDelta: (text) => send({ type: 'delta', text }),
              onAgain: () => send({ type: 'again' }),
              ...(SWITCHES.opening && input.data.opening && !tagged && !tags?.length && !answers && { onOpening: (text) => { trace.activity.opening = text; send({ type: 'opening', text }); } }),
            }, signal);
            signal.throwIfAborted();
            if (!result.answer.trim()) throw await noAnswer(new LumenError('generation_empty', 502), async () => result.usage);
            const note = after(trace.activity.page);
            trace.activity.page = note?.kind === 'files' ? { ...note, time: came } : note;
            if (typed) trace.activity.typed = true;
            if (answers) trace.activity.answers = answers;
            trace.mark('citations', result.sources.length);
            trace.mark('complete');
            signal.throwIfAborted();
            const detail = store.append(id, { question, provider, model, ...result, activity: trace.activity },
              { observed, replace, erasures }, learningMode);
            audit?.({ actor: 'model', action: 'chat.answer', entity: id, beforeRef: replace,
              afterRef: detail.turns.at(-1)?.id, outcome: 'accepted' });
            if (sent) changes?.answered(id, detail.turns.at(-1), sent, replace);
            return detail;
          } catch (error) {
            const code = signal.aborted ? 'cancelled' : generationErrorCode(error);
            audit?.({ actor: 'model', action: 'chat.answer', entity: id, beforeRef: replace, outcome: code });
            throw error instanceof NoAnswer && error.code === code ? error : new LumenError(code, 502);
          }
        });
      },
    },
  ];
}
