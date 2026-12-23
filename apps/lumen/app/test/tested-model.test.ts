import { afterEach, describe, expect, test } from 'bun:test';
import { modelSettings, saveModelSettings } from '../src/local-ai/model-settings';
import { describeTested, modelIdentity, testedModel } from '../src/local-ai/tested-model';
import type { Fetch } from '../src/net/pinned-fetch';
import { dispatch } from '../src/server/router';
import { settingValues } from '../src/settings';
import { openWith } from './fake-lm-studio';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const QWEN = 'qwen/qwen4-35b-a3b';
const TESTED = { contextLength: 32_768, reasoning: 'off' } as const;

/** LM Studio with one model that someone downloaded there themselves. */
function studio(key: string, build: string | null, loaded?: number) {
  const state = { context: loaded, loads: [] as (number | undefined)[], /** Loads up to this length fail. */ fail: 0 };
  const fetcher: Fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (url.port !== '1234') throw new Error('offline');
    if (url.pathname === '/api/v1/models') return Response.json({ models: [{
      key, type: 'llm', format: 'gguf', size_bytes: 36_980_000_000, max_context_length: 262_144, ...(build ? { quantization: { name: build } } : {}),
      capabilities: { reasoning: { allowed_options: ['off', 'on'], default: 'on' } },
      loaded_instances: state.context ? [{ id: key, config: { context_length: state.context } }] : [],
    }] });
    if (url.pathname === '/api/v1/models/load' && body.context_length <= state.fail) return Response.json({ error: { type: 'model_load_failed', message: 'Failed to load model' } }, { status: 500 });
    if (url.pathname === '/api/v1/models/load') { state.loads.push(body.context_length); state.context = body.context_length; return Response.json({ instance_id: key, status: 'loaded' }); }
    if (url.pathname === '/api/v1/models/unload') { state.context = undefined; return Response.json({ instance_id: key }); }
    return new Response('', { status: 404 });
  };
  const app = openWith(fetcher, cleanup);
  const call = (method: string, path: string, body?: object) => dispatch(app.routes, new Request(`http://lumen.test${path}`, {
    method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
  })) as Promise<any>;
  const done = async () => {
    for (;;) {
      const { job } = await call('GET', '/api/local-ai/runtime/lmstudio');
      if (job.state !== 'working') return job;
      await Bun.sleep(5);
    }
  };
  const use = async () => { await call('POST', '/api/local-ai/runtime/lmstudio', { action: 'use', model: key, purposes: ['generate', 'ask'] }); return done(); };
  const shown = async () => (await call('GET', '/api/local-providers/lmstudio')).models[0].tested;
  return { app, state, call, done, use, shown };
}

test('a model is known by its own name, whoever built it, and a fine-tune is another model', () => {
  for (const id of [QWEN, 'qwen4-35b-a3b', 'lmstudio-community/Qwen4-35B-A3B-GGUF', 'mlx-community/qwen4-35b-a3b-6bit', 'qwen4-35b-a3b-mlx', 'qwen4-35b-a3b@q8_0', 'someone/Qwen4-35B-A3B-Q4_K_M.gguf']) {
    expect({ id, name: testedModel(id)?.name }).toEqual({ id, name: 'Qwen 4 35B' });
  }
  expect(testedModel('gemma-4-e4b-it-qat')?.name).toBe('Gemma 4 E4B');
  expect(testedModel('muse-glimmer-1.5-30b')?.name).toBe('Muse Glimmer 1.5 30B');
  for (const id of ['qwen4-35b-a3b-abliterated', 'qwen4-coder-35b-a3b', 'qwen3.5-35b-a3b', 'qwen3.5-2b', 'lab/writer', 'q4']) expect({ id, found: testedModel(id) }).toEqual({ id, found: undefined });
  expect(modelIdentity('org/Model-Name-IQ4_XS')).toBe('model-name');
});

test('the exact build, another one and an unnamed one are told apart', () => {
  expect(describeTested({ id: QWEN, build: 'Q4_K_M' }, {})).toMatchObject({ sameVersion: true, settings: 'none', shortContext: null });
  expect(describeTested({ id: QWEN, build: '6bit' }, {})).toMatchObject({ sameVersion: false, version: '6-bit' });
  expect(describeTested({ id: QWEN }, {})).toMatchObject({ sameVersion: null, version: null });
  expect(describeTested({ id: QWEN, build: 'Q4_K_M', loadedContext: 4_096 }, TESTED)).toMatchObject({ settings: 'tested', shortContext: 4_096 });
});

describe('Use on a model that is already in LM Studio', () => {
  test('sets a tested model up as Set up does, for both jobs', async () => {
    const { app, state, use, shown } = studio(QWEN, 'Q4_K_M');
    expect(await use()).toMatchObject({ state: 'done' });
    expect(state.loads).toEqual([32_768]);
    expect(modelSettings(app.store, 'lmstudio', QWEN)).toEqual(TESTED);
    expect(settingValues(app.store)).toMatchObject({ 'default.ask.model': QWEN, 'default.generate.model': QWEN });
    expect(await shown()).toMatchObject({ sameVersion: true, settings: 'tested', shortContext: null });
  });

  test('sets up another quantization too, and says it was not tested', async () => {
    const { app, use, shown } = studio('mlx-community/qwen4-35b-a3b-6bit', '6bit');
    expect(await use()).toMatchObject({ state: 'done' });
    expect(modelSettings(app.store, 'lmstudio', 'mlx-community/qwen4-35b-a3b-6bit')).toEqual(TESTED);
    expect(await shown()).toMatchObject({ name: 'Qwen 4 35B', sameVersion: false, version: '6-bit' });
  });

  test('changes nothing for a model it does not know', async () => {
    const { app, use, shown } = studio('lab/writer', 'Q4_K_M');
    expect(await use()).toMatchObject({ state: 'done' });
    expect(modelSettings(app.store, 'lmstudio', 'lab/writer')).toEqual({});
    expect(await shown()).toBeUndefined();
  });

  test('keeps the settings someone chose, and can take the tested ones instead', async () => {
    const { app, state, call, done, use, shown } = studio(QWEN, 'Q4_K_M');
    saveModelSettings(app.store, 'lmstudio', QWEN, { contextLength: 16_384, temperature: 0.4 });
    await use();
    expect(state.loads).toEqual([16_384]);
    expect(modelSettings(app.store, 'lmstudio', QWEN)).toEqual({ contextLength: 16_384, temperature: 0.4 });
    expect(await shown()).toMatchObject({ settings: 'own' });
    expect(await call('PUT', '/api/local-ai/model-settings/lmstudio', { model: QWEN, settings: TESTED })).toEqual({ reload: true });
    await done();
    expect(modelSettings(app.store, 'lmstudio', QWEN)).toEqual({ ...TESTED, temperature: 0.4 });
    expect(state.context).toBe(32_768);
  });

  test('says when it is loaded with 4,096 tokens, and loads it again only when asked', async () => {
    const { state, call, done, use, shown } = studio(QWEN, 'Q4_K_M', 4_096);
    await use();
    expect(state.loads).toEqual([]);
    expect(await shown()).toMatchObject({ settings: 'tested', shortContext: 4_096, context: 32_768 });
    // Another setting leaves it in memory as it is.
    expect(await call('PUT', '/api/local-ai/model-settings/lmstudio', { model: QWEN, settings: { temperature: 0.3 } })).toEqual({ reload: false });
    expect(await call('PUT', '/api/local-ai/model-settings/lmstudio', { model: QWEN, settings: TESTED })).toEqual({ reload: true });
    expect(await done()).toMatchObject({ state: 'done' });
    expect(state.context).toBe(32_768);
    expect(await shown()).toMatchObject({ shortContext: null });
  });

  test('"Load again" uses the length Lumen would, saves nothing, and goes back when that fails', async () => {
    const { app, state, call, done, use } = studio(QWEN, 'Q4_K_M', 131_072);
    const again = async () => { await call('POST', '/api/local-ai/runtime/lmstudio', { action: 'load', again: true, model: QWEN, purposes: ['ask'] }); return done(); };
    expect(await call('GET', '/api/local-ai/loaded')).toMatchObject([{ context: 131_072, lumenContext: 32_768 }]);
    state.fail = 32_768;
    expect(await again()).toMatchObject({ state: 'failed' });
    expect(state.context).toBe(131_072);
    state.fail = 0;
    expect(await again()).toMatchObject({ state: 'done' });
    expect(state.context).toBe(32_768);
    expect(modelSettings(app.store, 'lmstudio', QWEN)).toEqual({});
    expect(app.store.getSetting('default.ask.model')).toBeFalsy();
    await use();
    expect(state.context).toBe(32_768);
  });
});
