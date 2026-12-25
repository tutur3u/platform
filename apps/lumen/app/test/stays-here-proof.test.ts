// A project that stays on this Mac, with Ollama and LM Studio at their usual addresses. Both are invented, and so are the records. Nothing leaves this process.
import { afterEach, describe, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { ChatDetail } from '../src/chat/types';
import { LumenError } from '../src/errors';
import type { FinderStatus } from '../src/review/types';
import { dispatch } from '../src/server/router';
import type { Goes } from '../src/chat-files/types';
import { goesWords } from '../src/ui/lib/files-go';
import { en, type MessageKey } from '../src/ui/i18n/en';
import { LOCAL_PROVIDERS, localGenerator } from '../src/llm/local';
import { saveModelSettings } from '../src/local-ai/model-settings';
import { type AskLink, RunsHere } from '../src/local-ai/runs-here';
import { memoryKeychain, temporaryHome } from './helpers';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const MODEL = 'paper-boat', SEARCH = 'tiny-embed';
const RECORDS = '{"records":[{"title":"High water","body":"At six.","tags":"tide"}]}';
type Program = 'ollama' | 'lmstudio';
const HAS_IT = () => Response.json({ capabilities: ['completion', 'embedding'], details: { format: 'gguf' } });
const ELSEWHERE = () => Response.json({ capabilities: ['completion'], remote_host: 'https://example.test' });
type Kit = Awaited<ReturnType<typeof setup>>;

/** What a program says before it is asked. `link` missing: there is no command. */
interface Says { link?: AskLink; show?: () => Response; list?: () => Response; /** Hears that Ollama is asked what is in memory, the last thing before a model counts as loaded. */ memory?: () => void; /** Answers the question itself, for a program that wants it another way. */ reply?: (path: string) => Response | undefined | Promise<Response> }

async function setup(provider: Program, says: Says = {}, here = true) {
  const { home, cleanup: remove } = temporaryHome();
  const state = { answer: 'High water is at six.', sent: [] as string[], says };
  const app = openApp(home, {
    keychain: memoryKeychain(), logsPath: ':memory:',
    localLink: async (port, signal) => { if (!state.says.link) throw new Error('no command'); return state.says.link(port, signal); },
    localFetch: async (input, init) => {
      const { pathname, port } = new URL(input instanceof Request ? input.url : input);
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      if (port === '11434') {
        if (pathname === '/api/tags') return Response.json({ models: [{ name: MODEL, size: 1e9 }] });
        if (pathname === '/api/ps') { state.says.memory?.(); return Response.json({ models: [{ name: MODEL, size: 1e9, context_length: 8_192 }] }); }
        if (pathname === '/api/show') return state.says.show?.() ?? HAS_IT();
        if (pathname === '/api/generate') return Response.json({ done: true });
      } else if (pathname === '/api/v1/models') {
        return state.says.list?.() ?? Response.json({ models: [MODEL, SEARCH].map((key) => ({ key, type: key === MODEL ? 'llm' : 'embedding', format: 'gguf', size_bytes: 1e9, max_context_length: 8_192, loaded_instances: [{ id: key, config: { context_length: 8_192 } }] })) });
      } else if (pathname === '/v1/models') return Response.json({ data: [{ id: MODEL }] });
      if (!/chat|embed/.test(pathname)) return new Response('404 page not found', { status: 404 });
      state.sent.push(JSON.stringify(body));
      const own = await state.says.reply?.(pathname);
      if (own) return own;
      if (pathname === '/api/embed') return Response.json({ embeddings: body.input.map(() => [1, 0.5]) });
      if (pathname === '/v1/embeddings') return Response.json({ data: body.input.map((_: string, index: number) => ({ index, embedding: [1, 0.5] })) });
      if (pathname === '/api/chat') return new Response([{ message: { content: state.answer } }, { message: { content: '' }, done: true, done_reason: 'stop', prompt_eval_count: 12, eval_count: 3 }].map((line) => `${JSON.stringify(line)}\n`).join(''), { headers: { 'content-type': 'application/x-ndjson' } });
      if (!body.stream) return Response.json({ choices: [{ index: 0, message: { role: 'assistant', content: state.answer }, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 } });
      const part = (delta: object, finish: string | null = null) => `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: MODEL, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
      return new Response(`${part({ role: 'assistant', content: state.answer })}${part({}, 'stop')}data: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });
    },
  });
  cleanup.push(remove, app.close);
  const call = <T>(method: string, path: string, body?: object) => dispatch(app.routes, new Request(`http://lumen.test/api/${path}`, { method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json' } })) as Promise<T>;
  await call('PUT', 'settings', { values: { 'embeddings.provider': 'off' } });
  app.store.createRecords('default-notes', Array.from({ length: 4 }, (_, at) => ({ title: `Tide ${at}`, body: 'High water at the pier.' })));
  if (here) await call('PUT', 'ai-scope', { here: true });
  return { app, provider, state, call };
}

const lastLine = async (reply: Response) => JSON.parse((await reply.text()).trim().split('\n').at(-1)!) as { type: string; code?: string };
const codeOf = (error: { code?: string; message: string }) => error.code ?? error.message;
async function ask({ call, provider }: Kit, chat?: string, opening = false) {
  const id = chat ?? (await call<{ id: string }>('POST', 'chat', { scope: { kind: 'all' } })).id;
  const { thread: { scope }, turns } = await call<ChatDetail>('GET', `chat/${id}`);
  const last = turns.at(-1), latest = last ? { id: last.id, createdAt: last.createdAt } : null;
  const { type, code } = await lastLine(await call<Response>('POST', `chat/${id}/send`, { question: 'When is high water?', provider, model: MODEL, thinking: 'standard', observed: { scope, studio: [], latest }, ...(opening && { opening }) }));
  return { id, ended: code ?? type };
}

/** Each kind of work that sends a person's words, with how it ended. */
const WORK: Record<string, (kit: Kit) => Promise<string | null | undefined>> = {
  'an answer in a chat': async (kit) => (await ask(kit)).ended,
  // As the page asks: a short first message goes to the same model before the answer.
  'a new chat on the page': async (kit) => (await ask(kit, undefined, true)).ended,
  'new records': async ({ call, provider, state }) => {
    state.answer = RECORDS;
    const { type, code } = await lastLine(await call<Response>('POST', 'collections/default-notes/generate/stream', { provider, model: MODEL, instruction: 'Tides', count: 1 }));
    return code ?? type;
  },
  'a search for connections': async ({ app, call, provider, state }) => {
    state.answer = '{"suggestions":[]}';
    // It goes to the saved model. The request only names the one that the person saw.
    await call('PUT', 'settings', { values: { 'default.ask.provider': provider, 'default.ask.model': MODEL } });
    await call('POST', 'graph/suggest', { provider, model: MODEL });
    await app.mind.finder.finished();
    const { last } = await call<FinderStatus>('GET', 'graph/suggest');
    return last?.error ?? last?.outcome;
  },
  'work in the background': ({ app, provider }) => app.generation.workspaceText({ provider, model: MODEL, system: 'Sort.', prompt: 'High water at the pier.', operation: 'process', background: true }).then(() => 'done', codeOf),
  'the search index': async ({ call, provider }) => {
    await call('PUT', 'settings', { values: { 'embeddings.provider': provider, 'embeddings.model': SEARCH } });
    return call('POST', 'embeddings/index', {}).then(() => 'done', codeOf);
  },
};
const REFUSED: [Program, string, string, Says][] = [
  ['lmstudio', 'is linked', 'local_link_on', { link: async () => 'on' }],
  ['lmstudio', 'says nothing clear about the link', 'local_link_unknown', { link: async () => 'unknown' }],
  ['lmstudio', 'has no command', 'local_link_unknown', {}],
  ['lmstudio', 'is another program', 'local_server_unknown', { link: async () => 'off', list: () => new Response('', { status: 404 }) }],
  ['ollama', 'says nothing about the model', 'local_server_unknown', { show: () => Response.json({}) }],
  ['ollama', 'is another program', 'local_server_unknown', { show: () => new Response('404 page not found', { status: 404 }) }],
  ['ollama', 'has the model on another computer', 'local_model_elsewhere', { show: () => ELSEWHERE() }],
];

describe.each(Object.entries(WORK))('%s', (name, run) => {
  test.each(REFUSED)('sends nothing to %s when it %s', async (provider, _what, code, says) => {
    const kit = await setup(provider, says);
    expect(await run(kit)).toBe(name === 'the search index' && code === 'local_model_elsewhere' ? 'embeddings_passed_on' : code);
    expect(kit.state.sent).toEqual([]);
  });

  test.each<[Program, Says]>([['lmstudio', { link: async () => 'off' }], ['ollama', {}]])('works with %s when the model runs here', async (provider, says) => {
    const kit = await setup(provider, says);
    expect(await run(kit)).toBe('done');
    expect(kit.state.sent.length).toBeGreaterThan(0);
  });

  test.each(REFUSED.filter(([, , code]) => code !== 'local_model_elsewhere'))('goes on with %s where the cloud is allowed, also when it %s', async (provider, _what, _code, says) => {
    const kit = await setup(provider, says, false);
    await run(kit);
    expect(kit.state.sent.length).toBeGreaterThan(0);
  });
});

describe('Ollama is asked again right before each request', () => {
  // The new chat of a page has two requests at once, so there is no last load to count.
  test.each(Object.entries(WORK).filter(([name]) => name !== 'the search index' && name !== 'a new chat on the page'))('%s: the model moved to another computer after it was loaded', async (_name, run) => {
    // A chat loads the model twice, once to know its room. What comes after the last time is only the check before the words go out.
    let loads = 0, last = 0;
    const first = await setup('ollama', { memory: () => { loads += 1; }, reply: () => { last ||= loads; return undefined; } });
    expect(await run(first)).toBe('done');
    expect(last).toBeGreaterThan(0);
    let left = last;
    const kit = await setup('ollama', { memory: () => { left -= 1; }, show: () => left > 0 ? HAS_IT() : ELSEWHERE() });
    expect(await run(kit)).toBe('local_model_elsewhere');
    expect(left).toBe(0);
    expect(kit.state.sent).toEqual([]);
  });

  test.each<[string, (path: string) => Response | undefined]>([
    ['takes no thinking level', (path) => path === '/api/chat' ? Response.json({ error: 'this model does not support thinking' }, { status: 400 }) : undefined],
    ['has only the other address', (path) => path === '/api/chat' ? new Response('', { status: 405 }) : undefined],
  ])('a second try, for a program that %s, does not go out when the model moved meanwhile', async (_what, reply) => {
    const kit = await setup('ollama');
    saveModelSettings(kit.app.store, 'ollama', MODEL, { reasoning: 'high' });
    let moved = false;
    kit.state.says = { show: () => moved ? ELSEWHERE() : HAS_IT(), reply: (path) => { moved = true; return reply(path); } };
    // One try went to this computer, so it is not said that nothing was sent.
    expect(await WORK['work in the background']!(kit)).toBe('reply_stopped');
    expect(kit.state.sent).toHaveLength(1);
  });

  test('the same second tries go out while the model stays here', async () => {
    const kit = await setup('ollama', { reply: (path) => path === '/api/chat' ? new Response('', { status: 405 }) : undefined });
    expect(await WORK['work in the background']!(kit)).toBe('done');
    expect(kit.state.sent).toHaveLength(2);
  });
});

test('a project told to stay here between two tries gets no second one from a linked LM Studio, and hears that one went out', async () => {
  const kit = await setup('lmstudio', {}, false);
  kit.state.says = { link: async () => 'on', reply: async () => { await kit.call('PUT', 'ai-scope', { here: true }); return new Response('', { status: 405 }); } };
  expect(await WORK['new records']!(kit)).toBe('reply_stopped');
  expect(kit.state.sent).toHaveLength(1);
});

test('the link is asked again for the next question of the same chat', async () => {
  const kit = await setup('lmstudio', { link: async () => 'off' });
  const { id, ended } = await ask(kit);
  expect(ended).toBe('done');
  const { length } = kit.state.sent;
  kit.state.says = { link: async () => 'on' };
  expect((await ask(kit, id)).ended).toBe('local_link_on');
  expect(kit.state.sent).toHaveLength(length);
});

test('a new chat on the page gets its first message and its answer from LM Studio when it is not linked', async () => {
  const kit = await setup('lmstudio', { link: async () => 'off' });
  expect((await ask(kit, undefined, true)).ended).toBe('done');
  expect(kit.state.sent).toHaveLength(2);
});

test('a new chat says that LM Studio is linked and nothing was sent, also when the first message was given up while the command took its time', async () => {
  let asked = 0;
  const kit = await setup('lmstudio', { link: async (_port, signal) => { asked += 1; await Promise.race([Bun.sleep(3_300), new Promise((done) => signal.addEventListener('abort', done, { once: true }))]); return 'on'; } });
  expect((await ask(kit, undefined, true)).ended).toBe('local_link_on');
  expect(asked).toBe(2);
  expect(kit.state.sent).toEqual([]);
});

test('an answer that is held back after its first message went out does not say that nothing was sent', async () => {
  const kit = await setup('lmstudio');
  kit.state.says = { link: async () => kit.state.sent.length ? 'on' : 'off' };
  expect((await ask(kit, undefined, true)).ended).toBe('reply_stopped');
  expect(kit.state.sent).toHaveLength(1);
});

test('the question for the search index is not sent either, and the answer goes on without it', async () => {
  const kit = await setup('lmstudio', { link: async () => 'off' });
  await WORK['the search index']!(kit);
  kit.state.sent.length = 0;
  kit.state.says = { link: async () => 'on' };
  await ask(kit);
  expect(kit.state.sent).toEqual([]);
});

test('nothing is sent when the model is changed while LM Studio is still asked', async () => {
  const kit = await setup('lmstudio');
  await kit.call('PUT', 'settings', { values: { 'default.ask.provider': 'lmstudio', 'default.ask.model': MODEL } });
  kit.state.says = { link: async () => { await kit.call('PUT', 'local-providers/lmstudio', { baseURL: 'http://localhost:4321/v1' }); return 'off'; } };
  expect((await ask(kit)).ended).not.toBe('done');
  expect(kit.state.sent).toEqual([]);
});

test.each<[Program]>([['ollama'], ['lmstudio']])('the last check is asked once and right before the words go to %s, whenever the project is allowed to use the cloud meanwhile', async (provider) => {
  const { app } = await setup(provider, {}, false);
  /** What happened when the project stayed here for the first `looks` times it was asked. */
  const run = async (looks: number, refuses = false) => {
    const order: string[] = [];
    let asked = 0;
    const fetcher = async (input: string | URL | Request) => {
      const { pathname } = new URL(input instanceof Request ? input.url : input);
      if (pathname === '/api/tags') return Response.json({ models: [{ name: MODEL, size: 1e9 }] });
      if (pathname === '/api/ps') return Response.json({ models: [{ name: MODEL, size: 1e9, context_length: 8_192 }] });
      if (pathname === '/api/show') return HAS_IT();
      if (pathname === '/api/generate') return Response.json({ done: true });
      if (pathname === '/api/v1/models') return Response.json({ models: [{ key: MODEL, type: 'llm', format: 'gguf', size_bytes: 1e9, max_context_length: 8_192, loaded_instances: [{ id: MODEL, config: { context_length: 8_192 } }] }] });
      if (!pathname.includes('chat')) return new Response('', { status: 404 });
      order.push('words');
      return pathname === '/api/chat' ? Response.json({ message: { content: 'At six.' }, done: true, done_reason: 'stop', prompt_eval_count: 12, eval_count: 3 })
        : Response.json({ choices: [{ index: 0, message: { role: 'assistant', content: 'At six.' }, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 } });
    };
    const proof = new RunsHere(() => (asked += 1) <= looks, async () => 'off', fetcher);
    const answer = await localGenerator(LOCAL_PROVIDERS.find(({ id }) => id === provider)!, app.store, fetcher, undefined, undefined, undefined, undefined, proof).prepareText!(MODEL);
    const ended = await answer({
      system: 'Answer.', messages: [{ role: 'user', content: 'When is high water?' }], signal: new AbortController().signal,
      still: () => { order.push('check'); if (refuses) throw new LumenError('record_erased', 409); },
    }).then(() => 'done', codeOf);
    return { order, asked, ended };
  };
  const { order, asked } = await run(Infinity);
  expect(order).toEqual(['check', 'words']);
  expect(asked).toBeGreaterThan(2);
  for (let looks = 0; looks < asked; looks++) {
    expect(await run(looks)).toMatchObject({ order: ['check', 'words'], ended: 'done' });
    // What the check itself says arrives, not that the program did not answer.
    expect(await run(looks, true)).toMatchObject({ order: ['check'], ended: 'record_erased' });
  }
});

test('the status of LM Studio says that it is linked, and nothing while that is off or not known', async () => {
  for (const [link, linked] of [['on', true], ['off', undefined], ['unknown', undefined]] as const) {
    const { call } = await setup('lmstudio', { link: async () => link }, false);
    expect(await call('GET', 'local-providers/lmstudio')).toMatchObject({ state: 'running' });
    expect((await call<{ linked?: boolean }>('GET', 'local-providers/lmstudio')).linked).toBe(linked);
    expect(await call('GET', 'local-providers/ollama')).not.toHaveProperty('linked');
  }
});

test('a file for a linked LM Studio is not said to stay here', async () => {
  const words = (goes: Goes) => goesWords(goes, (key: MessageKey, values = {}) => Object.entries(values).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, String(value)), en[key]), 'en');
  for (const [provider, link, named] of [['lmstudio', 'on', true], ['lmstudio', 'off', false], ['ollama', 'on', false]] as const) {
    const { call } = await setup(provider, { link: async () => link }, false);
    const goes = await call<Goes>('GET', `chat-files/goes?${new URLSearchParams({ provider, model: MODEL, file: 'document' })}`);
    expect(goes.receivers).toEqual(named ? [{ label: 'LM Studio', place: 'linked', uses: ['answer'] }] : []);
    expect(words(goes).includes(en['files.local'])).toBe(!named);
    expect(words(goes).includes(en['models.linkedState'])).toBe(named);
  }
});
