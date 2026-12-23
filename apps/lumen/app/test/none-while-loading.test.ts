import { afterEach, expect, test } from 'bun:test';
import type { FinderStatus } from '../src/review/types';
import { dispatch } from '../src/server/router';
import { openWith } from './fake-lm-studio';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const MODEL = 'gemma4:e4b-it-qat';
const CHOSEN = { 'default.ask.provider': 'ollama', 'default.ask.model': MODEL };
const NONE = { 'default.ask.provider': 'off', 'default.ask.model': null };
const OTHER = { 'default.ask.provider': 'ollama', 'default.ask.model': 'small:latest' };

/** Ollama with the model not in memory yet. `loading` runs while it is being loaded, before anything can be sent. */
function setup() {
  const state = { loaded: false, loads: 0, chats: 0, loading: async () => {}, answering: undefined as (() => Promise<unknown>) | undefined };
  const app = openWith(async (input, init) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    if (pathname === '/api/tags') return Response.json({ models: [{ name: MODEL, size: 6_100_000_000 }, { name: 'small:latest', size: 1e9 }] });
    if (pathname === '/api/show') return Response.json({ capabilities: ['completion'] });
    if (pathname === '/api/ps') return Response.json({ models: state.loaded ? [{ name: MODEL, size: 7e9, context_length: 8_192 }] : [] });
    if (pathname === '/api/generate') {
      state.loads += 1;
      await state.loading();
      state.loaded = true;
      return Response.json({ done: true });
    }
    if (pathname === '/api/chat') {
      state.chats += 1;
      // An empty first reply makes Lumen ask again without the form.
      if (state.answering) { await state.answering(); return new Response(`${JSON.stringify({ message: { content: '' }, done: true, done_reason: 'stop' })}\n`, { headers: { 'content-type': 'application/x-ndjson' } }); }
      const picture = String(init?.body).includes('picture of one person');
      const content = picture ? '{"summary":"Tides.","questions":[],"steps":[]}' : '{"suggestions":[],"next":[],"know":[],"questions":[]}';
      return new Response([{ message: { content } }, { message: { content: '' }, done: true, done_reason: 'stop', prompt_eval_count: 12, eval_count: 3 }]
        .map((line) => `${JSON.stringify(line)}\n`).join(''), { headers: { 'content-type': 'application/x-ndjson' } });
    }
    return new Response('', { status: 404 });
  }, cleanup);
  const call = <T>(method: string, path: string, body?: object) => dispatch(app.routes, new Request(`http://lumen.test${path}`, {
    method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) })) as Promise<T>;
  const choose = (values: object) => call('PUT', '/api/settings', { values });
  const add = () => app.store.createRecords('default-notes', Array.from({ length: 8 }, (_, at) => ({ title: `Tide ${at}`, body: 'High water at the pier.' })));
  return { app, state, call, choose, add };
}
type Setup = ReturnType<typeof setup>;

const work: Record<string, (kit: Setup) => Promise<string | null | undefined>> = {
  'Find connections': async ({ app, call, add }) => {
    add();
    await call('POST', '/api/graph/suggest', { provider: 'ollama', model: MODEL });
    await app.mind.finder.finished();
    return (await call<FinderStatus>('GET', '/api/graph/suggest')).last?.error;
  },
  'advice about a record': async ({ call, add }) => {
    const [record] = add();
    const path = `/api/records/${record!.id}/guidance`;
    await call('POST', `${path}/generate`, { provider: 'ollama', model: MODEL, locale: 'en' });
    for (let tries = 0; tries < 400; tries += 1) {
      const { ai } = await call<{ ai: { working: boolean; error: string | null } | null }>('GET', path);
      if (!ai?.working) return ai?.error;
      await Bun.sleep(10);
    }
    throw new Error('Still working');
  },
  'the picture of the workspace': async ({ app, call, add }) => {
    add();
    app.store.setSetting('mind.ai.last', 'links');
    await call('PUT', '/api/mind/settings', { ai: true, aiDaily: 1 });
    await app.mind.run(true);
    return app.mind.status().ai.lastError;
  },
};

for (const [name, run] of Object.entries(work)) {
  test(`${name}: nothing is sent when None or another model is saved while the model is loading`, async () => {
    for (const choice of [NONE, OTHER]) {
      const kit = setup();
      await kit.choose(CHOSEN);
      kit.state.loading = async () => { await kit.choose(choice); };
      const error = await run(kit);
      expect(kit.state.loads).toBe(1);
      expect(kit.state.chats).toBe(0);
      // Background work stops quietly. What a person started says why.
      if (name !== 'the picture of the workspace') expect(error).toBe(choice === NONE ? 'suggest_no_model' : 'suggest_model_changed');
      expect(kit.app.mind.status().ai.usedToday).toBe(0);
    }
  });

  test(`${name}: the same model saved again while it is loading is still asked`, async () => {
    const kit = setup();
    await kit.choose(CHOSEN);
    kit.state.loading = async () => { await kit.choose(CHOSEN); };
    await run(kit);
    expect(kit.state).toMatchObject({ loads: 1, chats: 1 });
  });
}

test('advice about a record: None saved while the model answers stops the second try', async () => {
  const kit = setup();
  await kit.choose(CHOSEN);
  kit.state.answering = () => kit.choose(NONE);
  // The first try has left, so it is not said that nothing was sent.
  expect(await work['advice about a record']!(kit)).toBe('reply_stopped');
  expect(kit.state.chats).toBe(1);
});
