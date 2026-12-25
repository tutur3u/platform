import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../../src/app';
import type { ChatDetail, ChatStreamEvent } from '../../src/chat/types';
import type { Spent } from '../../src/usage/no-answer';
import type { CatalogModel } from '../../src/model-catalog/types';
import type { Fetch } from '../../src/net/pinned-fetch';
import { dispatch } from '../../src/server/router';
import { canaryKey, memoryKeychain, temporaryHome, withoutOllamaChat } from '../helpers';

const cleanup: (() => void)[] = [];
export const closeAll = () => { while (cleanup.length) cleanup.pop()?.(); };

export type Event = ChatStreamEvent | { type: 'error'; code: string; spent?: Spent };

/** What each provider sends around the words of a streamed answer. Reading the question takes 10 tokens, the answer 5. */
export const WIRE: Record<string, { model: string; start: unknown[]; text: (part: string) => unknown; end: unknown[]; asked: number | null; host: string; whole: (text: string) => unknown }> = {
  openai: {
    model: 'gpt-6-luna', host: 'api.openai.com', asked: null,
    start: [
      { type: 'response.created', response: { id: 'r', created_at: 1, model: 'gpt-6-luna' } },
      { type: 'response.output_item.added', output_index: 0, item: { type: 'message', id: 'm' } },
    ],
    text: (delta) => ({ type: 'response.output_text.delta', item_id: 'm', output_index: 0, delta }),
    end: [
      { type: 'response.output_item.done', output_index: 0, item: { type: 'message', id: 'm' } },
      { type: 'response.completed', response: { usage: { input_tokens: 10, output_tokens: 5 } } },
    ],
    whole: (text) => ({ id: 'r', created_at: 1, model: 'm', usage: { input_tokens: 10, output_tokens: 5 },
      output: [{ type: 'message', id: 'm', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }] }] }),
  },
  anthropic: {
    model: 'claude-haiku-5-5', host: 'api.anthropic.com', asked: 10,
    start: [
      { type: 'message_start', message: { id: 'm', model: 'claude-haiku-5-5', role: 'assistant', usage: { input_tokens: 4, cache_read_input_tokens: 6, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    ],
    text: (text) => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }),
    end: [
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } },
      { type: 'message_stop' },
    ],
    whole: (text) => ({ type: 'message', id: 'm', model: 'm', role: 'assistant', content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 } }),
  },
  google: {
    model: 'gemini-3.8-flash', host: 'generativelanguage.googleapis.com', asked: 10,
    start: [],
    text: (text) => ({ candidates: [{ content: { role: 'model', parts: [{ text }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 1, totalTokenCount: 11 } }),
    end: [{ candidates: [{ content: { role: 'model', parts: [] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 } }],
    whole: (text) => ({ candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 } }),
  },
  'tuturuuu-ai': {
    model: 'google/gemini-3.5-flash-lite', host: 'ai.tuturuuu.com', asked: null,
    start: [],
    text: (content) => ({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }] }),
    end: [
      { id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
      { id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } },
    ],
    whole: (content) => ({ id: 'c', object: 'chat.completion', created: 1, model: 'm', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }),
  },
};
export const PROVIDERS = Object.keys(WIRE);
/** A model on this computer answers in the same format as the last of them. */
WIRE.ollama = { ...WIRE['tuturuuu-ai']!, model: 'small:latest', host: 'localhost:11434' };
/** Invented prices for these models, so that no test needs the list that may come with Lumen. */
const priced = (models: string[][]): CatalogModel[] => models.map(([provider, model], index) => ({
  id: `${provider}/${model}`, provider: provider as CatalogModel['provider'], model: model!, name: model!, context: 1_000_000, capabilities: [],
  input: `0.00000${index + 2}`, output: `0.0000${index + 2}`, cacheRead: `0.0000002`, ...(provider === 'google' ? {} : { cacheWrite: `0.0000${index + 3}` }),
}));
export const PRICED = priced([['openai', 'gpt-6-luna'], ['anthropic', 'claude-haiku-5-5'], ['google', 'gemini-3.8-flash'], ['google', 'gemini-3.5-flash-lite'], ['google', 'gemini-4-neon']]);
/** The list of cloud models as it was fetched before. A public copy of Lumen comes without one, and it says what each model takes. */
export const knowModels = (home: string, capabilities: string[], models?: string[][]) =>
  writeFileSync(join(home, 'model-catalog.json'), JSON.stringify({ updatedAt: Date.now(), models: (models ? priced(models) : PRICED).map((model) => ({ ...model, name: model.name[0]!.toUpperCase() + model.name.slice(1), capabilities })) }));
const encoder = new TextEncoder();
const sse = (event: unknown) => encoder.encode(`data: ${JSON.stringify(event)}\n\n`);

/** A request as the provider gets it: every setting is in one of these. */
export interface SentRequest { method: string; url: string; headers: [string, string][]; body: string }
export const sentAs = (input: Parameters<Fetch>[0], init: NonNullable<Parameters<Fetch>[1]>): SentRequest => ({
  method: init.method ?? 'GET', url: String(input instanceof Request ? input.url : input), headers: [...new Headers(init.headers)], body: String(init.body),
});

/** A pretend provider whose reply the test writes piece by piece. It stays open until the test ends it. */
export function wire(provider: string) {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const { start, text, end } = WIRE[provider]!;
  const body = new ReadableStream<Uint8Array>({ start: (value) => { controller = value; } });
  const send = (events: unknown[]) => { for (const event of events) controller.enqueue(sse(event)); };
  return {
    response: () => new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
    start: () => send(start),
    say: (part: string) => send([text(part)]),
    raw: (event: unknown) => send([event]),
    end: () => { send(end); controller.close(); },
    close: () => controller.close(),
    fail: () => controller.error(new Error('connection reset, private text')),
  };
}

export async function open(provider: string, reply: (init: RequestInit, call: number) => Response | Promise<Response>, server: (fetcher: Fetch) => Fetch = withoutOllamaChat) {
  const temporary = temporaryHome();
  const calls: { body: Record<string, unknown>; url: string; signal: AbortSignal; sent: SentRequest }[] = [];
  const fetcher: Fetch = async (input, init = {}) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.host !== WIRE[provider]!.host) throw new TypeError('no other network');
    calls.push({ body: JSON.parse(String(init.body)), url: String(url), signal: init.signal!, sent: sentAs(input, init) });
    return reply(init, calls.length);
  };
  writeFileSync(join(temporary.home, 'model-catalog.json'), JSON.stringify({ updatedAt: Date.now(), models: PRICED }));
  const app = openApp(temporary.home, { keychain: memoryKeychain(), fetch: fetcher, localFetch: provider === 'ollama' ? server(fetcher) : async () => { throw new TypeError('refused'); }, logsPath: ':memory:' });
  cleanup.push(temporary.cleanup, app.close);
  const key = `${canaryKey()}~~~???+/=`;
  await app.secrets.set(provider === 'ollama' ? 'openai' : provider, key);
  app.store.createRecords('default-notes', [{ title: 'Willow', body: 'A tree' }]);
  const request = (path: string, body?: unknown) => dispatch(app.routes, new Request(`http://lumen.test${path}`, body === undefined ? {}
    : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  // These answers never wait for anything outside, so without this the prices would still be on their way from the disk.
  await request('/api/models/catalog');
  const thread = await request('/api/chat', { scope: { kind: 'all' } }) as { id: string };
  const detail = async () => await request(`/api/chat/${thread.id}`) as ChatDetail;
  const { scope } = (await detail()).thread;
  const send = async (thinking = 'standard', more: Record<string, unknown> = {}) => {
    const last = (await detail()).turns.at(-1);
    const response = await request(`/api/chat/${thread.id}/send`, { question: 'Which tree?', provider, model: WIRE[provider]!.model, thinking,
      observed: { scope, studio: [], latest: last ? { id: last.id, createdAt: last.createdAt } : null }, ...more }) as Response;
    const reader = response.body!.getReader();
    const events: Event[] = [];
    const decoder = new TextDecoder();
    let rest = '';
    /** Reads until `enough`, or to the end. */
    const until = async (enough: (events: Event[]) => boolean = () => false) => {
      while (!enough(events)) {
        const { done, value } = await reader.read();
        if (done) break;
        const parts = (rest + decoder.decode(value, { stream: true })).split('\n');
        rest = parts.pop()!;
        events.push(...parts.filter(Boolean).map((line) => JSON.parse(line) as Event));
      }
      return events;
    };
    return { until, /** The page is closed. The answer goes on. */ leave: () => reader.cancel(), stop: async () => { await request(`/api/chat/${thread.id}/stop`, {}); await reader.cancel(); }, said: () => events.flatMap((event) => event.type === 'delta' ? [event.text] : []).join('') };
  };
  const usage = () => app.db.query('SELECT input_tokens AS input, output_tokens AS output, error_code AS error FROM ai_usage').all();
  /** Everything a person, a log or a backup could read. */
  const stored = () => [
    ...(app.db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[])
      .map(({ name }) => { try { return JSON.stringify(app.db.query(`SELECT * FROM "${name}"`).all()); } catch { return ''; } }),
    JSON.stringify(app.logger.list({ limit: 100 })),
  ].join('\n');
  return { app, id: thread.id, key, calls, send, request, detail, usage, stored };
}

export const settled = async (done: () => boolean) => { for (let turn = 0; turn < 200 && !done(); turn += 1) await Bun.sleep(5); };
export const has = (text: string) => (events: Event[]) => events.flatMap((event) => event.type === 'delta' ? [event.text] : []).join('').includes(text);
