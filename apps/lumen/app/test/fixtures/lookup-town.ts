// A question in a chat whose model can look things up, with a pretend provider. Everything is invented.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../../src/app';
import { CHANGES_SETTING } from '../../src/chat-changes/types';
import type { ChatDetail, ChatScope } from '../../src/chat/types';
import type { ErasePlan } from '../../src/data/erase-types';
import type { CatalogModel } from '../../src/model-catalog/types';
import type { Fetch } from '../../src/net/pinned-fetch';
import { dispatch } from '../../src/server/router';
import { canaryKey, memoryKeychain, temporaryHome } from '../helpers';
import { type Event, PRICED, PROVIDERS, sentAs, type SentRequest, WIRE } from './answer-wire';
import { type Call, spoken } from './lookup-wire';

const cleanup: (() => void)[] = [];
/** What a test file ends after each test. */
export const cleanUp = () => { while (cleanup.length) cleanup.pop()!(); };

export type Body = Record<string, unknown>;
export interface Request_ { body: Body; signal: AbortSignal; /** Exactly what goes out, the body as it was written. */ sent: SentRequest }
/** What the pretend model does with a request. `number` finds a record by words in its line. */
export type Reply = (request: Request_, number: (words: string, body?: Body) => number, at: number) => Response | Promise<Response>;

export const NEEDLE = 'Who keeps the harbour lantern?';

export interface Options {
  tools?: boolean;
  key?: string;
  /** With the providers that look things up in an ordinary Lumen. Otherwise all of them do, so that each one's own way is tested. */
  asShipped?: boolean;
  /** Also ask whether a message wants a change. That is a request of its own, so it is off where requests are counted. */
  changes?: boolean;
  /** Answers in place of Firecrawl. Without it, nothing may go there. */
  web?: (path: string, body: Body, key: string | null, signal: AbortSignal, init: RequestInit) => Response | Promise<Response>;
  /** Hears of every address before anything answers, and of every name that is looked up. */
  heard?: (what: 'request' | 'name', host: string) => void;
  /** More about each model in the list, such as its prices. */
  model?: Partial<CatalogModel>;
  /** The web in the chat works on a Mac only. The tests run on every system. */
  platform?: string;
}

/** An invented harbour town with far more records than one question takes along. */
export async function town(provider: string, replies: Reply[], options: Options = {}) {
  const temporary = temporaryHome();
  const calls: Request_[] = [];
  const numberOf = (words: string, body = calls.at(-1)!.body) => {
    // In a request the text stands inside JSON, once or twice.
    const line = spoken(body).split(/\\+n/).findLast((part) => part.includes(words) && /^\D{0,40}\[\d+\]/.test(part));
    if (!line) throw new Error(`nothing says ${words}`);
    return Number(/\[(\d+)\]/.exec(line)![1]);
  };
  const fetcher: Fetch = async (input, init = {}) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    options.heard?.('request', url.host);
    if (options.web && url.host === 'api.firecrawl.dev') return options.web(url.pathname, JSON.parse(String(init.body)) as Body, new Headers(init.headers).get('authorization'), init.signal!, init);
    if (url.host !== WIRE[provider]!.host) throw new TypeError('no other network');
    calls.push({ body: JSON.parse(String(init.body)) as Body, signal: init.signal!, sent: sentAs(input, init) });
    const reply = replies[Math.min(calls.length, replies.length) - 1]!;
    return reply(calls.at(-1)!, numberOf, calls.length);
  };
  writeFileSync(join(temporary.home, 'model-catalog.json'), JSON.stringify({ updatedAt: Date.now(), models: PRICED.map((model) => ({ ...model, ...options.model, capabilities: [...(options.tools === false ? [] : ['tool-use']), 'vision', 'file-input'] })) }));
  const app = openApp(temporary.home, { platform: options.platform ?? 'darwin', keychain: memoryKeychain(), fetch: fetcher, localFetch: async (input) => { options.heard?.('request', new URL(String(input instanceof Request ? input.url : input)).host); throw new TypeError('refused'); }, logsPath: ':memory:', resolve: async (host) => { options.heard?.('name', host); return /^[\w.-]+-press\.com$/.test(host) ? [{ address: '93.184.215.14', family: 4 }] : []; }, ...(options.asShipped ? {} : { lookUp: PROVIDERS }) });
  cleanup.push(temporary.cleanup, app.close);
  await app.secrets.set(provider, options.key ?? canaryKey());
  const { store } = app;
  if (!options.changes) store.setSetting(CHANGES_SETTING, 'false');
  const text = (key: string, label: string) => ({ key, label, type: 'text' as const });
  const places = store.createCollection({ name: 'Places', fields: [text('title', 'Title'), text('about', 'About')] }).id;
  const people = store.createCollection({ name: 'People', fields: [text('name', 'Name'), text('note', 'Note'), { key: 'place', label: 'Works at', type: 'relation', target: places }] }).id;
  const add = (collection: string, data: Record<string, unknown>) => store.createRecords(collection, [data as never], 'user')[0]!.id;
  const mill = add(places, { title: 'Copper Mill', about: 'A bakery beside the canal.' });
  const ines = add(people, { name: 'Ines Vale', note: 'Bakes rye at dawn and answers on 555 0142.', place: mill });
  // Enough others in both datasets that a question gets those that fit it and only some of the rest.
  store.createRecords(people, Array.from({ length: 260 }, (_, n) => ({ name: `Porter ${n}`, note: `Carries crate number ${n}. ${'Nothing else is known. '.repeat(12)}` })), 'user');
  store.createRecords(places, Array.from({ length: 260 }, (_, n) => ({ title: `Quarry ${n}`, about: `Grey slate number ${n}. ${'Nothing else is known. '.repeat(12)}` })), 'user');
  const lantern = add(places, { title: 'Harbour lantern', about: 'Kept by Ines Vale since spring.' });
  const request = (path: string, body?: unknown, method = 'POST') => dispatch(app.routes, new Request(`http://localhost${path}`, body === undefined ? {}
    : { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  await request('/api/models/catalog');
  const open = async (scope: ChatScope = { kind: 'all' }) => (await request('/api/chat', { scope }) as { id: string }).id;
  const detail = async (id: string) => await request(`/api/chat/${id}`) as ChatDetail;
  const ask = async (id: string, question = NEEDLE, on: (event: Event, stop: () => void) => unknown = () => {}, more: object = {}) => {
    const { thread, turns, studio } = await detail(id);
    const last = turns.at(-1);
    const response = await request(`/api/chat/${id}/send`, { question, provider, model: WIRE[provider]!.model, observed: { scope: thread.scope, linked: thread.linked, studio, latest: last ? { id: last.id, createdAt: last.createdAt } : null }, ...more }) as Response;
    const reader = response.body!.getReader();
    /** As the Stop button. A page that only leaves changes nothing. */
    const stop = () => void app.routes.find(({ method, path }) => method === 'POST' && path === '/api/chat/:id/stop')!.handle({ params: { id }, body: {} } as never);
    const events: Event[] = [];
    const decoder = new TextDecoder();
    let rest = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const parts = (rest + decoder.decode(value, { stream: true })).split('\n');
      rest = parts.pop()!;
      for (const line of parts.filter(Boolean)) { const event = JSON.parse(line) as Event; events.push(event); await on(event, stop); }
    }
    return events;
  };
  const erase = async (id: string) => {
    const plan = await request(`/api/records/${id}/erase`) as ErasePlan;
    await request(`/api/records/${id}/erase`, { token: plan.token, confirm: true });
  };
  const usage = () => app.db.query('SELECT input_tokens AS input, output_tokens AS output, error_code AS error, cost_nanos AS cost FROM ai_usage').all() as { input: number; output: number; error: string | null; cost: number | null }[];
  return { app, store, calls, request, open, ask, detail, erase, usage, add, places, people, mill, ines, lantern, numberOf };
}
export const search = (query: string): Call => ({ name: 'search_records', input: { query } });
export const code = (events: Event[]) => { const last = events.at(-1)!; return last.type === 'error' ? last.code : last.type; };
