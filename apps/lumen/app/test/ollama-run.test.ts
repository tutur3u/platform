import { afterEach, describe, expect, test } from 'bun:test';
import { runRoom } from '../src/local-ai/run-defaults';
import { ollamaChat } from '../src/llm/ollama-chat';
import type { Fetch } from '../src/net/pinned-fetch';
import { dispatch } from '../src/server/router';
import { openWith } from './fake-lm-studio';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const E4B = 'gemma4:e4b-it-qat';
const NOTE = 'default-notes';
/** What Ollama uses when a request names no length, and the most this model holds. */
const ENGINE = 131_072;

const lines = (...items: object[]) => new Response(items.map((item) => `${JSON.stringify(item)}\n`).join(''), { headers: { 'content-type': 'application/x-ndjson' } });
const said = (content: string) => lines({ message: { content } }, { message: { content: '' }, done: true, done_reason: 'stop', prompt_eval_count: 12, eval_count: 3 });

/** Ollama started with a very large default context. It loads a model again whenever a request names another length. */
function fakeOllama(options: { loaded?: number; show?: () => Response | Promise<Response>; chat?: (body: any, signal?: AbortSignal | null) => Response | Promise<Response>; embed?: (body: any, signal?: AbortSignal | null) => Response | Promise<Response> } = {}) {
  const state = { context: options.loaded, loads: [] as number[], chats: [] as any[], paths: [] as string[] };
  const use = (body: any) => {
    const length = Math.min(body.options?.num_ctx ?? 262_144, ENGINE);
    if (state.context !== length) state.loads.push(state.context = length);
  };
  const fetcher: Fetch = async (input, init) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    state.paths.push(pathname);
    if (pathname === '/api/tags') return Response.json({ models: [{ name: E4B, size: 6_100_000_000 }] });
    if (pathname === '/api/show') return options.show?.() ?? Response.json({ capabilities: ['completion'] });
    if (pathname === '/api/ps') return Response.json({ models: state.context ? [{ name: E4B, size: 7e9, context_length: state.context }] : [] });
    if (pathname === '/api/generate') { use(body); return Response.json({ done: true }); }
    if (pathname === '/api/embed') return options.embed?.(body, init?.signal) ?? Response.json({ embeddings: body.input.map(() => [1, 0.5]) });
    if (pathname === '/api/chat' || pathname === '/v1/chat/completions') {
      use(body);
      state.chats.push(body);
      return options.chat?.(body, init?.signal) ?? said('Yes [1].');
    }
    return new Response('', { status: 404 });
  };
  const app = openWith(fetcher, cleanup);
  app.store.createRecords(NOTE, [{ title: 'Tide table' }]);
  const call = (method: string, path: string, body?: object) => dispatch(app.routes, new Request(`http://lumen.test${path}`, {
    method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) })) as Promise<any>;
  const ask = (more = {}) => app.generation.ask({ collectionId: NOTE, provider: 'ollama', model: E4B, question: 'When is the tide?', ...more });
  const background = () => app.generation.workspaceText({ provider: 'ollama', model: E4B, system: 's', prompt: 'p', operation: 'process', background: true });
  return { app, state, call, ask, background };
}

describe('the context length Ollama is asked for', () => {
  test('is the tested one in every request, so the model loads once', async () => {
    const { app, state, ask, background } = fakeOllama();
    const parts: string[] = [];
    expect(await ask({ onDelta: (part: string) => parts.push(part) })).toMatchObject({ answer: 'Yes [1].' });
    expect(parts.join('')).toBe('Yes [1].');
    await ask();
    await background();
    await app.generation.run({ collectionId: NOTE, provider: 'ollama', model: E4B, instruction: 'A note', count: 1 }).catch(() => {});
    expect(state.loads).toEqual([8_192]);
    expect(state.chats.length).toBeGreaterThanOrEqual(4);
    // Tested without reasoning, which Ollama would otherwise turn on by itself.
    for (const body of state.chats) expect(body).toMatchObject({ think: false, keep_alive: '30m', options: { num_ctx: 8_192 } });
    expect(state.paths).not.toContain('/v1/chat/completions');
  });

  test('stays what another app loaded, with no more records than in the test, until a person loads it again', async () => {
    const { app, state, call, ask } = fakeOllama({ loaded: ENGINE });
    app.store.createRecords(NOTE, Array.from({ length: 300 }, (_, index) => ({ title: `Tide ${index}`, body: 'High water at the pier. '.repeat(20) })));
    await ask();
    expect(state.loads).toEqual([]);
    expect(state.chats[0].options.num_ctx).toBe(ENGINE);
    // How long it stays in memory is up to that app as well.
    expect(state.chats[0]).not.toHaveProperty('keep_alive');
    expect(state.chats[0].messages.at(-1).content.length).toBeLessThan(25_000);
    expect(await call('GET', '/api/local-ai/loaded')).toMatchObject([{ model: E4B, context: ENGINE, lumenContext: 8_192 }]);
    const path = `/api/local-ai/model-settings/ollama`;
    expect(await call('GET', `${path}?model=${encodeURIComponent(E4B)}`)).toMatchObject({ loaded: true, context: ENGINE, defaults: { contextLength: 8_192, reasoning: 'off' } });
    expect(await call('PUT', path, { model: E4B, settings: { contextLength: 8_192 } })).toEqual({ reload: true });
    while ((await call('GET', '/api/local-ai/runtime/ollama')).job.state === 'working') await Bun.sleep(5);
    expect(state.loads).toEqual([8_192]);
    expect(await call('GET', '/api/local-ai/loaded')).toMatchObject([{ context: 8_192, lumenContext: null }]);
    await ask();
    expect(state.loads).toEqual([8_192]);
  });

  test('a length the model cannot hold does not load it again each time', async () => {
    const { app, state, call, ask } = fakeOllama();
    await call('PUT', '/api/local-ai/model-settings/ollama', { model: E4B, settings: { contextLength: 200_000 } });
    while ((await call('GET', '/api/local-ai/runtime/ollama')).job.state === 'working') await Bun.sleep(5);
    await ask();
    await ask();
    expect(state.loads).toEqual([ENGINE]);
    expect(app.store.getSetting('local.ollama.baseURL')).toBeNull();
  });

  test('decides how much is sent', () => {
    expect(runRoom(E4B, {}, ENGINE)).toMatchObject({ tokens: 8_192, chars: 40_000 });
    expect(runRoom(E4B, {}, 4_096)).toMatchObject({ tokens: 4_096, chars: 40_000 });
    // "Set up" saves the tested length, which is not a wish for more.
    expect(runRoom('qwen/qwen4-35b-a3b', { contextLength: 32_768 }, 32_768)).toMatchObject({ tokens: 32_768, chars: 40_000 });
    expect(runRoom('qwen/qwen4-35b-a3b', { contextLength: 65_536 }, 65_536)).toMatchObject({ tokens: 65_536, chars: 160_000 });
    expect(runRoom('other:7b', {}, 262_144)).toMatchObject({ tokens: 262_144, chars: 40_000 });
  });
});

describe('chat and related records side by side', () => {
  /** A chat that answers only once `finish` is called, or fails when it is cancelled. */
  function slowChat() {
    const started = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    let cancelled = 0;
    const chat = (_: object, signal?: AbortSignal | null) => {
      started.resolve();
      return new Promise<Response>((resolve, reject) => {
        void finish.promise.then(() => resolve(said('Done.')));
        signal?.addEventListener('abort', () => { cancelled += 1; reject(signal.reason); });
      });
    };
    return { chat, started: started.promise, finish: finish.resolve, cancelled: () => cancelled };
  }
  const embeddings = (call: ReturnType<typeof fakeOllama>['call']) => call('PUT', '/api/settings', { values: { 'embeddings.provider': 'ollama', 'embeddings.model': 'tiny-embed' } });

  test('records are indexed while a long answer is being written', async () => {
    const slow = slowChat();
    const { call, ask } = fakeOllama({ chat: slow.chat });
    await embeddings(call);
    const answer = ask();
    await slow.started;
    expect(await call('POST', '/api/embeddings/index', {})).toEqual({ indexed: 1, skipped: 0, total: 1 });
    slow.finish();
    expect(await answer).toMatchObject({ answer: 'Done.' });
  });

  test('a question stops unattended work, which can run again afterwards', async () => {
    const slow = slowChat();
    let first = true;
    const { ask, background } = fakeOllama({ chat: (body, signal) => { if (!first) return said('Yes [1].'); first = false; return slow.chat(body, signal); } });
    const waiting = background().catch((error) => error);
    await slow.started;
    expect(await ask()).toMatchObject({ answer: 'Yes [1].' });
    expect(await waiting).toMatchObject({ code: 'generation_busy' });
    expect(slow.cancelled()).toBe(1);
    expect((await background()).text).toBe('Yes [1].');
  });
});

describe('Ollama\'s own chat address', () => {
  const send = (fetcher: Fetch, body: object) => ollamaChat(8_192, fetcher)('http://127.0.0.1:11434/v1/chat/completions', { method: 'POST', body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: 'Hi' }], ...body }) });

  test('gets the same request in its own words', async () => {
    let seen: any;
    const response = await send(async (url, init) => { seen = { url: String(url), ...JSON.parse(String(init?.body)) }; return Response.json({ message: { content: '{}' }, done: true, done_reason: 'length', prompt_eval_count: 5, eval_count: 2 }); },
      { temperature: 0.2, top_p: 0.9, seed: 7, max_tokens: 100, reasoning_effort: 'none', response_format: { type: 'json_schema', json_schema: { name: 'x', schema: { type: 'object' } } } });
    expect(seen).toEqual({ url: 'http://127.0.0.1:11434/api/chat', model: 'm', stream: false, messages: [{ role: 'user', content: 'Hi' }], think: false, format: { type: 'object' },
      options: { num_ctx: 8_192, temperature: 0.2, top_p: 0.9, seed: 7, num_predict: 100 } });
    expect(await response.json()).toMatchObject({ choices: [{ message: { content: '{}' }, finish_reason: 'length' }], usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 } });
  });

  test('a stream keeps thinking apart, survives being cut anywhere and passes an error on', async () => {
    const whole = new TextEncoder().encode([{ message: { thinking: 'Hm' } }, { message: { content: 'Thủy triều' } }, { message: {}, done: true, done_reason: 'stop', prompt_eval_count: 1, eval_count: 1 }].map((item) => JSON.stringify(item)).join('\n'));
    const cut = () => new Response(new ReadableStream({ start(controller) { for (const byte of whole) controller.enqueue(new Uint8Array([byte])); controller.close(); } }));
    const text = await (await send(async () => cut(), { stream: true })).text();
    expect(text).toContain('"reasoning":"Hm"');
    expect(text).toContain('"content":"Thủy triều"');
    expect(text).toEndWith('data: [DONE]\n\n');
    expect(await (await send(async () => lines({ error: 'model runner crashed' }), { stream: true })).text()).toContain('"error":{"message":"model runner crashed"}');
  });

  test('a model without thinking levels is asked again without one, and a server without the address gets the request unchanged', async () => {
    const thinks: unknown[] = [];
    await send(async (_, init) => { const { think } = JSON.parse(String(init?.body)); thinks.push(think); return think ? Response.json({ error: '"m" does not support thinking' }, { status: 400 }) : Response.json({ message: {}, done: true }); }, { reasoning_effort: 'low' });
    expect(thinks).toEqual(['low', undefined]);
    const urls: string[] = [];
    await send(async (url) => { urls.push(new URL(String(url)).pathname); return new Response('404 page not found', { status: urls.length === 1 ? 404 : 200 }); }, {});
    expect(urls).toEqual(['/api/chat', '/v1/chat/completions']);
    const missing = await send(async () => Response.json({ error: "model 'm' not found" }, { status: 404 }), {});
    expect(await missing.text()).toContain('not found');
  });
});

describe('a saved model that Ollama passes on to another computer', () => {
  const remote = { capabilities: ['completion'], remote_host: 'https://ollama.com:443', remote_model: 'large:120b' };

  test('is refused before anything is sent, in every kind of request', async () => {
    const { app, state, ask, background } = fakeOllama({ show: () => Response.json(remote) });
    const run = { collectionId: NOTE, provider: 'ollama', model: E4B, instruction: 'A note', count: 1 } as const;
    for (const request of [() => ask(), () => ask({ onDelta: () => {} }), background, () => app.generation.run(run)]) {
      await expect(request()).rejects.toMatchObject({ code: 'local_model_elsewhere' });
    }
    expect([...new Set(state.paths)]).toEqual(['/api/show']);
  });

  test('counts for no daily limit when background work is refused, and the status says why', async () => {
    const { app, state, call } = fakeOllama({ show: () => Response.json(remote) });
    app.store.setSetting('default.ask.provider', 'ollama');
    app.store.setSetting('default.ask.model', E4B);
    app.mind.configure({ ai: true, aiDaily: 1 });
    const id = app.store.createRecords(NOTE, [{ title: 'Harbour library', body: 'Kofi pays for the opening.' }])[0]!.id;
    const read = async () => (await call('GET', `/api/records/${id}/guidance`)).ai;
    await call('POST', `/api/records/${id}/guidance/generate`, { provider: 'ollama', model: E4B, locale: 'en', auto: true });
    for (let tries = 0; tries < 200 && (await read()).working; tries += 1) await Bun.sleep(5);
    expect(await read()).toMatchObject({ error: 'local_model_elsewhere', over: false });
    await app.mind.run(true);
    expect(app.mind.status().ai).toMatchObject({ usedToday: 0, state: 'ready', lastError: 'local_model_elsewhere' });
    expect(state.chats).toEqual([]);
    // Home says that no summary comes, but only while this model is the chosen one.
    expect(app.mind.status().ai.elsewhere).toBe(true);
    app.store.setSetting('default.ask.model', 'another:4b');
    expect(app.mind.status().ai.elsewhere).toBe(false);
  });

  test('is asked again by itself, and Home stops saying so once it runs here', async () => {
    let where: object = remote;
    const { app } = fakeOllama({ show: () => Response.json(where) });
    app.store.setSetting('default.ask.provider', 'ollama');
    app.store.setSetting('default.ask.model', E4B);
    app.mind.configure({ ai: true });
    app.store.createRecords(NOTE, [{ title: 'Harbour library', body: 'Kofi pays for the opening.' }]);
    await app.mind.run(true);
    expect(app.mind.status().ai.elsewhere).toBe(true);
    where = { capabilities: ['completion'] };
    (app.generation as unknown as { workspaceText: unknown }).workspaceText = async () => ({ text: '{"summary":"The library opens.","points":[],"questions":[],"steps":[],"suggestions":[]}', model: E4B });
    await app.mind.run(true);
    expect(app.mind.status().ai).toMatchObject({ elsewhere: false, lastError: null });
  });

  test('is noticed when the name is given to another model between two questions', async () => {
    let answer: object = { capabilities: ['completion'] };
    const { state, ask } = fakeOllama({ show: () => Response.json(answer) });
    await ask();
    const before = state.chats.length;
    answer = remote;
    await expect(ask()).rejects.toMatchObject({ code: 'local_model_elsewhere' });
    expect(state.chats).toHaveLength(before);
  });

  test('gets nothing while Ollama does not say where it runs', async () => {
    for (const show of [() => new Response('', { status: 500 }), () => Promise.reject(new TypeError('refused'))]) {
      const { state, ask } = fakeOllama({ show });
      await expect(ask()).rejects.toHaveProperty('code');
      expect(state.chats).toHaveLength(0);
    }
  });
});
