// A model on another computer in the network. Nothing leaves this process: the servers, the names and the records are invented.
import { afterEach, describe, expect, test } from 'bun:test';
import type { ChatDetail } from '../src/chat/types';
import type { FinderStatus } from '../src/review/types';
import { saveModelSettings } from '../src/local-ai/model-settings';
import { dispatch } from '../src/server/router';
import type { LocalProject } from '../src/workspaces/catalog';
import { openWith } from './fake-lm-studio';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const MODEL = 'gemma4:e4b-it-qat';
const [THERE, OTHER, HERE] = ['192.168.4.20:11434', '192.168.4.21:11434', 'localhost:11434'];
const RECORDS = '{"records":[{"title":"High water","body":"At six.","tags":"tide"}]}';
const lines = (...parts: object[]) => new Response(parts.map((part) => `${JSON.stringify(part)}\n`).join(''), { headers: { 'content-type': 'application/x-ndjson' } });
const says = (content: string) => lines({ message: { content } }, { message: { content: '' }, done: true, done_reason: 'stop', prompt_eval_count: 12, eval_count: 3 });

type Kit = Awaited<ReturnType<typeof setup>>;
type Change = (kit: Kit) => Promise<unknown>;
const stay: Change = ({ call }) => call('PUT', '/api/ai-scope', { here: true });
const move = (host: string): Change => ({ call }) => call('PUT', '/api/local-providers/ollama', { baseURL: `http://${host}/v1` });

/** Ollama at every address, with the model not in memory. `loading` runs before anything can be sent, `showing` when it is asked where the model runs, `first` answers the first request. */
async function setup(host = THERE) {
  const state = { loaded: new Set<string>(), asked: [] as string[], loading: async () => {}, showing: async () => {}, first: undefined as (() => Promise<Response>) | undefined, answer: 'High water is at six.' };
  const app = openWith(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname === '/api/tags') return Response.json({ models: [{ name: MODEL, size: 6_100_000_000 }] });
    if (url.pathname === '/api/show') await state.showing();
    if (url.pathname === '/api/show') return Response.json({ capabilities: ['completion'], details: { format: 'gguf' } });
    if (url.pathname === '/api/ps') return Response.json({ models: state.loaded.has(url.host) ? [{ name: MODEL, size: 7e9, context_length: 8_192 }] : [] });
    if (url.pathname === '/api/generate') { await state.loading(); state.loaded.add(url.host); return Response.json({ done: true }); }
    // Asked for a whole reply, Ollama is asked at its other address.
    const whole = url.pathname === '/v1/chat/completions';
    if (url.pathname !== '/api/chat' && !whole) return new Response('', { status: 404 });
    expect(String(init?.body)).toContain(MODEL);
    state.asked.push(url.host);
    return state.asked.length === 1 && state.first ? state.first() : whole ? Response.json({ choices: [{ index: 0, message: { role: 'assistant', content: state.answer }, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 } }) : says(state.answer);
  }, cleanup);
  const inside = <T>(project: string | undefined, method: string, path: string, body?: object) => dispatch(app.routes, new Request(`http://lumen.test${path}`, {
    method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', ...(project && { 'x-lumen-project': project }) } })) as Promise<T>;
  const call = <T>(method: string, path: string, body?: object) => inside<T>(undefined, method, path, body);
  await call('PUT', '/api/settings', { values: Object.fromEntries(['ask', 'generate'].flatMap((job) => [[`default.${job}.provider`, 'ollama'], [`default.${job}.model`, MODEL]])) });
  await call('PUT', '/api/local-providers/ollama', { baseURL: `http://${host}/v1` });
  app.store.createRecords('default-notes', Array.from({ length: 8 }, (_, at) => ({ title: `Tide ${at}`, body: 'High water at the pier.' })));
  return { app, state, call, inside };
}

const lastLine = async (reply: Response) => JSON.parse((await reply.text()).trim().split('\n').at(-1)!) as { type: string; code?: string };
/** Each kind of work, with how it ended. */
const WORK: Record<string, (kit: Kit, more?: { opening: boolean }) => Promise<string | null | undefined>> = {
  'a chat answer': async ({ call }, more) => {
    const { id } = await call<{ id: string }>('POST', '/api/chat', { scope: { kind: 'all' } });
    const { scope } = (await call<ChatDetail>('GET', `/api/chat/${id}`)).thread;
    const { type, code } = await lastLine(await call<Response>('POST', `/api/chat/${id}/send`, { question: 'When is high water?', provider: 'ollama', model: MODEL, thinking: 'standard', observed: { scope, studio: [], latest: null }, ...more }));
    return code ?? type;
  },
  'new records': async ({ call, state }) => {
    state.answer = RECORDS;
    const { type, code } = await lastLine(await call<Response>('POST', '/api/collections/default-notes/generate/stream', { provider: 'ollama', model: MODEL, instruction: 'Tides', count: 1 }));
    return code ?? type;
  },
  'a search for connections': async ({ app, call, state }) => {
    state.answer = '{"suggestions":[]}';
    await call('POST', '/api/graph/suggest', { provider: 'ollama', model: MODEL });
    await app.mind.finder.finished();
    const { last } = await call<FinderStatus>('GET', '/api/graph/suggest');
    return last?.error ?? last?.outcome;
  },
};

describe.each(Object.entries(WORK))('%s', (name, run) => {
  test.each([['the project is told to stay on this Mac', stay], ['another address is entered', move(OTHER)]] as [string, Change][])('sends nothing when %s while the model is loading', async (_change, change) => {
    const kit = await setup();
    kit.state.loading = async () => { kit.state.loading = async () => {}; await change(kit); };
    // A chat asks for the room of the model first, and that request itself is ended.
    expect(await run(kit)).toBe(change === stay && name === 'a chat answer' ? 'project_stays_here' : 'suggest_model_changed');
    expect(kit.state.asked).toEqual([]);
  });

  // Ollama is asked again at its other address, without a stream, without a form or without a thinking level.
  test.each([['without that address', () => new Response('', { status: 405 })], ['that takes no thinking level', () => Response.json({ error: 'this model does not support thinking' }, { status: 400 })]])('is not tried again by a server %s once the project was told to stay on this Mac', async (_server, refused) => {
    const kit = await setup();
    saveModelSettings(kit.app.store, 'ollama', MODEL, { reasoning: 'high' });
    kit.state.first = async () => { await stay(kit); return refused(); };
    expect(await run(kit)).toBe('stays_here_stopped');
    expect(kit.state.asked).toEqual([THERE]);
  });

  test('is tried again at the same address when nothing was changed', async () => {
    const kit = await setup();
    kit.state.first = async () => new Response('', { status: 405 });
    expect(await run(kit)).toBe('done');
    expect(kit.state.asked.length).toBeGreaterThan(1);
    expect(new Set(kit.state.asked)).toEqual(new Set([THERE]));
  });

  test('goes on with a model on this Mac', async () => {
    const kit = await setup(HERE);
    kit.state.loading = () => stay(kit) as Promise<void>;
    expect(await run(kit)).toBe('done');
    expect(kit.state.asked).toEqual([HERE]);
  });
});

test('a new chat whose first message went to another computer does not say that nothing was sent once the project was told to stay on this Mac', async () => {
  const kit = await setup();
  kit.app.store.setSetting('retrieval.method', 'classic');
  // The search by meaning takes its time, and the first message does not wait for it.
  Object.assign(kit.app.generation, { embeddings: { rankQuestion: async () => {
    for (let tries = 0; !kit.state.asked.length && tries < 200; tries++) await Bun.sleep(10);
    // The answer itself is still to come, and now it may not go there any more.
    await stay(kit);
    return undefined;
  } } });
  // The model was loaded before the search, so the last look before the answer is what stops it.
  expect(await WORK['a chat answer']!(kit, { opening: true })).toBe('reply_stopped');
  expect(kit.state.asked).toEqual([THERE]);
});

test('another project that is told to stay on this Mac stops nothing here', async () => {
  const kit = await setup();
  const { id } = await kit.call<LocalProject>('POST', '/api/workspaces', { name: 'Harbour', project: 'Harbour' });
  kit.state.loading = () => kit.inside(id, 'PUT', '/api/ai-scope', { here: true });
  expect(await WORK['a chat answer']!(kit)).toBe('done');
  expect(kit.state.asked).toEqual([THERE]);
});
