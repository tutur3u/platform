import { afterEach, describe, expect, test } from 'bun:test';
import { LOCAL_PROVIDERS, localGenerator } from '../src/llm/local';
import { LocalJobs, type LocalJob } from '../src/local-ai/jobs';
import { LmStudio } from '../src/local-ai/lm-studio';
import type { LmStudioCommand } from '../src/local-ai/lms-command';
import { defaultReasoning, type ModelSettingsView } from '../src/local-ai/model-options';
import { mergeModelSettings, modelSettings, saveModelSettings } from '../src/local-ai/model-settings';
import type { Fetch } from '../src/net/pinned-fetch';
import { OllamaRun } from '../src/local-ai/ollama-run';
import { modelSettingsRoutes } from '../src/server/model-settings-routes';
import { dispatch } from '../src/server/router';
import { readDraft } from '../src/ui/lib/model-draft';
import { fakeStudio, MODEL, openWith } from './fake-lm-studio';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const open = (fetcher: Fetch) => openWith(fetcher, cleanup);
const lmstudio = LOCAL_PROVIDERS.find((provider) => provider.id === 'lmstudio')!;

describe('model settings', () => {
  test('reach the request, and instructions and length only an answer', async () => {
    const { state, fetcher } = fakeStudio({ loaded: 32_768 });
    const { store } = open(fetcher);
    saveModelSettings(store, 'lmstudio', MODEL, { temperature: 0.2, topP: 0.9, topK: 40, maxTokens: 900, repeatPenalty: 1.1, seed: 7, reasoning: 'low', instructions: 'Answer briefly.' });
    const run = await localGenerator(lmstudio, store, fetcher).prepareText!(MODEL);
    const input = { system: 'Rules.', messages: [{ role: 'user' as const, content: 'q' }], signal: new AbortController().signal, onDelta: () => {} };
    await run({ ...input, answer: true });
    await run(input);
    const [answer, background] = state.chats;
    expect(answer).toMatchObject({ temperature: 0.2, top_p: 0.9, top_k: 40, max_tokens: 900, repeat_penalty: 1.1, seed: 7, reasoning_effort: 'low' });
    expect(JSON.stringify(answer!.messages)).toContain('Answer briefly.');
    expect(background).toMatchObject({ temperature: 0.2, reasoning_effort: 'low' });
    expect(background!.max_tokens).toBeUndefined();
    expect(JSON.stringify(background!.messages)).not.toContain('Answer briefly.');
  });

  test('start this model on low reasoning, show it, and leave a chosen level alone', async () => {
    const { state, fetcher } = fakeStudio({ loaded: 32_768 });
    const app = open(fetcher);
    const ask = async (question: string) => {
      await app.generation.ask({ provider: 'lmstudio', model: MODEL, question });
      return state.chats.at(-1)!.reasoning_effort;
    };
    app.store.createRecords(app.store.listCollections()[0]!.id, [{ title: 'Tide table' }]);
    expect(await ask('Tide?')).toBe('low');
    saveModelSettings(app.store, 'lmstudio', MODEL, { temperature: 0.4 });
    expect(await ask('Tide?')).toBe('low');
    saveModelSettings(app.store, 'lmstudio', MODEL, { reasoning: 'xhigh' });
    expect(await ask('Tide?')).toBe('xhigh');
    const view = await routes(fakeStudio()).call<ModelSettingsView>('GET');
    expect(view).toMatchObject({ settings: {}, defaults: { reasoning: 'low' } });
    expect(defaultReasoning('unsloth/muse-glimmer-1.5-30b', [])).toBeUndefined();
    expect(defaultReasoning('gemma-4-12b-it-qat', ['off', 'on'])).toBeUndefined();
  });

  test('are kept per model, and refuse what is out of range, unknown or secret', () => {
    const { store } = open(fakeStudio().fetcher);
    saveModelSettings(store, 'lmstudio', 'a', mergeModelSettings({ topK: 3 }, { temperature: 0, topK: null }));
    expect(modelSettings(store, 'lmstudio', 'a')).toEqual({ temperature: 0 });
    expect(modelSettings(store, 'lmstudio', 'b')).toEqual({});
    for (const bad of [{ temperature: 3 }, { topK: 1.5 }, { contextLength: '8192' }, { other: 1 }, { reasoning: 'extreme' }, { seed: Number.NaN }, { instructions: 'x'.repeat(4_001) }, [], null]) {
      expect(() => mergeModelSettings({}, bad)).toThrow('invalid_setting');
    }
    store.setSetting('local.lmstudio.model.a', '{"temperature":99,"topP":0.5}');
    expect(modelSettings(store, 'lmstudio', 'a')).toEqual({ topP: 0.5 });
  });

  function routes(fake: ReturnType<typeof fakeStudio>, command: LmStudioCommand | undefined = fake.command) {
    const { store } = open(fake.fetcher);
    let finished = Promise.withResolvers<LocalJob>();
    const jobs = new LocalJobs((_, state) => finished.resolve(state));
    cleanup.push(() => jobs.close());
    const list = modelSettingsRoutes(store, new LmStudio(fake.fetcher, command), jobs, new OllamaRun(fake.fetcher));
    const call = <T>(method: string, body?: object, path = 'lmstudio', query = '') => dispatch(list, new Request(`http://lumen.test/api/local-ai/model-settings/${path}?model=${encodeURIComponent(MODEL)}${query}`, {
      method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: MODEL, ...body }) } : {}),
    })) as Promise<T>;
    const done = async () => { const state = await finished.promise; finished = Promise.withResolvers(); return state; };
    return { store, call, done };
  }

  test('show only what the runtime and model take', async () => {
    const full = await routes(fakeStudio({ loaded: 8_192 })).call<ModelSettingsView>('GET');
    expect(full).toMatchObject({ context: 8_192, maxContext: 1_048_576, loaded: true, reasoning: ['low', 'medium', 'high', 'xhigh'], defaults: { contextLength: 32_768 } });
    expect(full.supported).toEqual(expect.arrayContaining(['contextLength', 'gpu', 'keepMinutes', 'reasoning', 'topK']));
    const plain = fakeStudio();
    const server = routes(plain, { ...plain.command, available: () => false });
    const view = await server.call<ModelSettingsView>('GET');
    expect(view.supported).toContain('contextLength');
    expect(view.supported).not.toContain('gpu');
    await expect(server.call('PUT', { settings: { gpu: 1 } })).rejects.toMatchObject({ code: 'invalid_setting' });
    const other = await routes(fakeStudio()).call<ModelSettingsView>('GET', undefined, 'ollama');
    expect(other.supported).toEqual(['contextLength', 'temperature', 'topP', 'maxTokens', 'seed', 'instructions']);
  });

  test('the tested reasoning can be saved when LM Studio lists no levels, and no other', async () => {
    const model = 'qwen/qwen3.5-4b';
    const fake = fakeStudio();
    const fetcher: Fetch = async (input) => String(input instanceof Request ? input.url : input).endsWith('/api/v1/models')
      ? Response.json({ models: [{ key: model, type: 'llm', format: 'gguf', max_context_length: 32_768, loaded_instances: [] }] }) : new Response('', { status: 404 });
    const { store, call } = routes({ ...fake, fetcher });
    await expect(call('PUT', { model, settings: { reasoning: 'low' } })).rejects.toMatchObject({ code: 'invalid_setting' });
    expect(await call<object>('PUT', { model, settings: { reasoning: 'off' } })).toEqual({ reload: false });
    expect(modelSettings(store, 'lmstudio', model)).toEqual({ reasoning: 'off' });
  });

  test('an answer setting saves at once; a load setting loads the model again first', async () => {
    const fake = fakeStudio({ loaded: 8_192 });
    const { store, call, done } = routes(fake);
    expect(await call<object>('PUT', { settings: { temperature: 0.3 } })).toEqual({ reload: false });
    expect(fake.state.unloads).toBe(0);
    expect(await call<object>('PUT', { settings: { contextLength: 65_536, gpu: 0.5, keepMinutes: 5 } })).toEqual({ reload: true });
    expect(await done()).toMatchObject({ state: 'done' });
    expect(fake.state.loads).toEqual([{ context_length: 65_536, gpu: 0.5, keep: 5 }]);
    expect(modelSettings(store, 'lmstudio', MODEL)).toEqual({ temperature: 0.3, contextLength: 65_536, gpu: 0.5, keepMinutes: 5 });
    await call('PUT', { reset: true });
    await done();
    expect(modelSettings(store, 'lmstudio', MODEL)).toEqual({});
    expect(fake.state.context).toBe(32_768);
  });

  test('a load that fails goes back to the settings that worked and keeps them', async () => {
    const fake = fakeStudio({ loaded: 16_384, most: 32_768 });
    const { store, call, done } = routes(fake);
    saveModelSettings(store, 'lmstudio', MODEL, { contextLength: 16_384, keepMinutes: 5 });
    await call('PUT', { settings: { contextLength: 262_144 } });
    expect(await done()).toEqual({ state: 'failed', error: 'local_memory', model: MODEL });
    expect(fake.state.context).toBe(16_384);
    expect(modelSettings(store, 'lmstudio', MODEL)).toEqual({ contextLength: 16_384, keepMinutes: 5 });
  });

  test('the memory estimate comes from LM Studio', async () => {
    const { call } = routes(fakeStudio());
    expect(await call<object>('GET', undefined, 'lmstudio/estimate', '&contextLength=65536')).toEqual({ estimate: { bytes: 20 * 1024 ** 3, allowed: true } });
  });

  test('the form reads what is typed, with a decimal comma, and marks what cannot be used', () => {
    const view: Parameters<typeof readDraft>[1] = { settings: { temperature: 0.5, seed: 3 }, supported: ['contextLength', 'temperature', 'topK', 'seed'], maxContext: 40_000 };
    expect(readDraft({ temperature: '0,7', seed: '' }, view)).toEqual({ changes: { temperature: 0.7, seed: null }, invalid: [] });
    expect(readDraft({ temperature: '0.5', seed: '3', contextLength: '50000', topK: 'x' }, view)).toEqual({ changes: {}, invalid: ['contextLength', 'topK'] });
  });
});
