import { nativeContract } from '../src/main/engine/contract.ts';
import assert from 'node:assert/strict';
import {
  createServer,
  type IncomingHttpHeaders,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import { KeptText } from '../src/main/chat/kept-text.ts';
import { type ChatHost, createChatTable } from '../src/main/chat/table.ts';
import type { Question } from '../src/main/chat/words.ts';
import type { Page } from '../src/main/pages/bridge.ts';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';

export const PROJECT = '11111111-1111-4111-8111-111111111111';
export const OTHER = '22222222-2222-4222-8222-222222222222';
export const CHAT = '33333333-3333-4333-8333-333333333333';
export const TURN = '44444444-4444-4444-8444-444444444444';
export const RUN = '55555555-5555-4555-8555-555555555555';
export const SECRET = 'made-up-secret-that-no-page-may-see-0000000';
export const HERE = 'http://127.0.0.1:11434/v1';
export const FAR = 'http://10.0.0.7:11434/v1';

export const thread = (title = 'Bread') => ({
  id: CHAT,
  title,
  pinned: false,
  scope: { kind: 'all' },
  provider: null,
  model: null,
  createdAt: 1,
  updatedAt: 2,
});
export const detail = (title?: string, answer = 'At noon.') => ({
  thread: thread(title),
  studio: [],
  usage: { requests: 1 },
  turns: [
    {
      id: TURN,
      question: 'When is the bread ready?',
      answer,
      activity: { mode: 'standard', steps: [] },
      sources: [{ id: 'bread', title: 'Bread', collectionId: 'bakes', n: 1 }],
      provider: 'ollama',
      model: 'small',
      createdAt: 5,
    },
  ],
});
const model = (provider: string, name: string, place: string) => ({
  provider,
  label: `${provider} server`,
  model: name,
  place,
  sizeBytes: 5,
});
const directory = (opens: string) => ({
  root: PROJECT,
  current: PROJECT,
  opens,
  workspaces: [
    {
      id: PROJECT,
      name: 'Bakery',
      projects: [PROJECT, OTHER].map((id) => ({
        id,
        name: id,
        workspaceId: PROJECT,
      })),
    },
  ],
});

type Heard = {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
};

/** An engine that is not one: it notes what arrives and says what it is told. */
async function standIn(t: TestContext) {
  const heard: Heard[] = [];
  const say = {
    opens: PROJECT,
    detail: detail() as object,
    models: [
      model('ollama', 'small', 'device'),
      model('lmstudio', 'mid', 'network'),
      model('google', 'large', 'cloud'),
    ],
    index: { provider: 'off', model: '' } as object,
    address: { ollama: HERE, lmstudio: FAR } as Record<string, string>,
    /** Whether LM Studio says that it works alone. */
    link: undefined as string | undefined,
    answers: [] as object[],
    usual: null as object | null,
    web: {
      on: false,
      here: false,
      key: false,
      daily: 100,
      today: {},
    } as object,
    changes: { on: true, atOnce: false } as object,
    /** What the engine says about files, for the model that is asked for. */
    goes: (_url: URL): object => ({ receivers: [], files: [], reads: true }),
    /** The models of the programs on this Mac. */
    installed: {} as Record<string, object[]>,
    /** Answers that are not the usual ones, by method and path. */
    other: new Map<string, (to: ServerResponse) => void>(),
  };
  const streams: ServerResponse[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (part) => {
      body += part;
    });
    request.on('end', () => {
      const { method = '', url = '', headers } = request;
      heard.push({ method, url, headers, body });
      const json = (value: unknown) => void response.end(JSON.stringify(value));
      const other = say.other.get(`${method} ${url}`);
      if (typeof other === 'function') return other(response);
      if (url === '/api/workspaces') return json(directory(say.opens));
      if (url === '/api/models/choices')
        return json({
          models: say.models,
          more: [
            { provider: 'openai', label: 'OpenAI', need: 'key', hint: 'x' },
            ...(say.models.some(({ provider }) => provider === 'ollama')
              ? []
              : [{ provider: 'ollama', label: 'Ollama', need: 'setup' }]),
          ],
          usual: { ask: say.usual, suggest: null },
        });
      if (url === '/api/embeddings/status') return json(say.index);
      if (url.startsWith('/api/local-providers/'))
        return json({
          baseURL: say.address[url.split('/').at(-1) ?? ''],
          state: 'running',
          ...(url.endsWith('/lmstudio') && { link: say.link, linked: true }),
          label: 'Server',
          models: say.installed[url.split('/').at(-1) ?? ''] ?? [],
        });
      if (url.startsWith('/api/chat-files/goes'))
        return json(say.goes(new URL(url, 'http://x')));
      if (method === 'POST' && url === '/api/chat-files') {
        const at = heard.filter((one) => one.url === url).length;
        return json({
          original: { id: `original-${at}`, record: `record-${at}`, name: 'x' },
          cut: false,
          existed: false,
        });
      }
      if (url === '/api/answers') return json(say.answers);
      if (url === '/api/web') return json(say.web);
      if (url === '/api/chat-changes/settings') return json(say.changes);
      if (url.endsWith('/send') || url.includes('/answer?')) {
        response.writeHead(200, { 'content-type': 'application/x-ndjson' });
        response.flushHeaders();
        streams.push(response);
        return;
      }
      if (/\/(?:stop|seen)$/.test(url) || method === 'DELETE')
        return json({ ok: true });
      if (method === 'GET' && /^\/api\/chat(?:\?|$)/.test(url))
        return json([thread()]);
      if (method === 'GET') return json(say.detail);
      return json(thread());
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { heard, say, streams, origin, server };
}

export async function aChatApp(t: TestContext, given: Partial<ChatHost> = {}) {
  const engine = await standIn(t);
  const now = {
    engine: {
      origin: engine.origin,
      secret: SECRET,
      contract: nativeContract,
      version: '0.7.0',
    } as ReturnType<ChatHost['engine']>,
    isOpen: true,
    files: true,
    /** Clicks of the person that nothing has used yet. */
    clicks: 0,
    /** The button that the person presses: 0 is no and Escape. */
    button: 1,
    onAsk: async () => {},
    asked: [] as Question[],
    starts: 0,
    /** The account on the website. */
    person: null as string | null | undefined,
  };
  const kept = new KeptText({
    person: () => now.person,
    isOpen: () => now.isOpen,
  });
  const host: ChatHost = {
    engine: () => now.engine,
    async start() {
      now.starts += 1;
      return false;
    },
    samples: false,
    isOpen: () => now.isOpen,
    maySend: async () => now.files,
    async ask(question) {
      now.asked.push(question);
      await now.onAsk();
      return now.button;
    },
    language: 'en',
    kept,
  };
  // As they are given, so a language that changes goes on changing.
  Object.defineProperties(host, Object.getOwnPropertyDescriptors(given));
  const table = createChatTable(host);
  const make = () => createOwnCalls([table], () => now.isOpen);
  let own = make();
  const aPage = () => {
    const page = { project: null, there: true, isCurrent: () => page.there };
    return page satisfies Page;
  };
  const page = aPage();
  const wasClicked = () => {
    if (!now.clicks) return false;
    now.clicks -= 1;
    return true;
  };
  /** What the page gets: `{ value }`, `{ code }`, or null for a plain no. */
  const call = async (
    name: string,
    values: unknown = {},
    from: Page = page
  ) => {
    if (name === 'modelsWithClick') {
      now.clicks = 1;
      name = 'models';
    }
    own = make();
    const answer = await own(`chat.${name}`, values, {
      wasClicked,
      page: from,
    });
    assert.ok(!JSON.stringify(answer).includes(SECRET));
    return answer.ok
      ? (answer.value as { value?: unknown; code?: string })
      : null;
  };
  const seen = async (from: Page = page) => {
    const chat = (await call('chat', { chat: CHAT }, from)) as {
      value: { seen: string };
    };
    return chat.value.seen;
  };
  const question = async (more: object = {}, from: Page = page) => ({
    chat: CHAT,
    question: 'And the rolls?',
    provider: 'ollama',
    model: 'small',
    place: 'device',
    search: 'device',
    locale: 'en',
    seen: await seen(from),
    ...more,
  });
  /** One question with one click. */
  const ask = async (more: object = {}, from: Page = page) => {
    const values = await question(more, from);
    now.clicks = 1;
    return call('ask', values, from);
  };
  const sent = () => engine.heard.filter(({ url }) => url.endsWith('/send'));
  return {
    ...engine,
    now,
    kept,
    table,
    page,
    aPage,
    call,
    seen,
    question,
    ask,
    sent,
  };
}

export const until = async (probe: () => boolean) => {
  for (let turn = 0; turn < 600 && !probe(); turn += 1)
    await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(probe());
};
export const line = (event: object) => `${JSON.stringify(event)}\n`;
export const CLOUD = { provider: 'google', model: 'large', place: 'cloud' };
/** All that Lumen may say of LM Link when that doesn't rule out another computer. */
export const NOT_ALONE = [
  ['LM Link is on', 'on'],
  ['Lumen can’t tell whether LM Link is on', 'unknown'],
  ['Lumen says nothing about LM Link', undefined],
  ['Lumen says something new about LM Link', 'something new'],
] as const;
/** LM Studio at an address of this Mac, as the engine names it. */
export const NEAR = model('lmstudio', 'mid', 'device');
export const UNSURE = { provider: 'lmstudio', model: 'mid', place: 'unsure' };
export const NETWORK = { provider: 'lmstudio', model: 'mid', place: 'network' };
