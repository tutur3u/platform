import { afterEach, describe, expect, test } from 'bun:test';
import { CURATED_LOCAL_MODELS, isSafePullModelName } from '../src/local-ai/catalog';
import { LmStudio } from '../src/local-ai/lm-studio';
import { type Machine, parseApps, parseMemInfo, parseReachable, parseVmStat, usableMemory } from '../src/local-ai/machine';
import { kindFromName, parseOllamaFacts } from '../src/local-ai/model-facts';
import { modelSettings } from '../src/local-ai/model-settings';
import { memoryFit, SHORT_CONTEXT } from '../src/local-ai/memory-fit';
import { betterThan, recommend } from '../src/local-ai/recommendations';
import { RECOMMENDED_MODELS } from '../src/local-ai/recommended-models';
import type { ModelPick } from '../src/local-ai/recommendations';
import type { Fetch } from '../src/net/pinned-fetch';
import { dispatch } from '../src/server/router';
import { settingValues } from '../src/settings';
import { chunk, openWith, sse } from './fake-lm-studio';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()?.(); });

const GIB = 1024 ** 3;
const llama8b = {
  'general.architecture': 'llama', 'llama.block_count': 32, 'llama.attention.head_count': 32,
  'llama.attention.head_count_kv': 8, 'llama.embedding_length': 4096, 'llama.context_length': 131_072,
};

/** Ollama with one model of each kind, and LM Studio with an embedding model whose name does not say so. */
const servers: Fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  const asked = init?.body ? JSON.parse(String(init.body)).model : undefined;
  if (url.pathname === '/api/tags') return Response.json({ models: [
    { name: 'sample-chat:8b', size: 4_700_000_000, digest: 'a' }, { name: 'sample-vectors:latest', size: 300_000_000, digest: 'b' },
  ] });
  if (url.pathname === '/api/show') return Response.json(asked === 'sample-chat:8b'
    ? { capabilities: ['completion', 'vision'], model_info: llama8b } : { capabilities: ['embedding'] });
  if (url.pathname === '/api/v1/models') return Response.json({ models: [
    { key: 'lab/quiet-model', type: 'embedding' }, { key: 'lab/writer', display_name: 'Lab Writer', type: 'llm', max_context_length: 65_536,
      capabilities: { vision: true }, loaded_instances: [{ id: 'lab/writer', config: { context_length: 16_384 } }] },
  ] });
  return new Response('not found', { status: 404 });
};

function open(fetcher = servers) {
  const app = openWith(fetcher, cleanup);
  const call = (method: string, path: string, body?: object) => dispatch(app.routes, new Request('http://lumen.test' + path, {
    method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
  })) as Promise<any>;
  return { app, call, save: (values: object) => call('PUT', '/api/settings', { values }) };
}

describe('a model is only used for what it can do', () => {
  for (const [provider, model] of [['ollama', 'sample-vectors:latest'], ['lmstudio', 'lab/quiet-model'], ['openai', 'text-embedding-3-small']] as const) {
    test(`${model} is refused for Ask and Generate, and nothing is saved`, async () => {
      const { app, save } = open();
      for (const task of ['ask', 'generate']) {
        await expect(save({ [`default.${task}.provider`]: provider, [`default.${task}.model`]: model })).rejects.toMatchObject({ code: 'local_model_purpose' });
        expect(settingValues(app.store)[`default.${task}.model`]).toBeNull();
      }
    });
  }

  test('changing only the model checks it with the saved provider', async () => {
    const { save } = open();
    await save({ 'default.ask.provider': 'ollama', 'default.ask.model': 'sample-chat:8b' });
    await expect(save({ 'default.ask.model': 'sample-vectors:latest' })).rejects.toMatchObject({ code: 'local_model_purpose' });
  });

  test('a chat model is refused for related records', async () => {
    const { save } = open();
    await expect(save({ 'embeddings.provider': 'lmstudio', 'embeddings.model': 'lab/writer' })).rejects.toMatchObject({ code: 'local_model_purpose' });
    await save({ 'embeddings.provider': 'lmstudio', 'embeddings.model': 'lab/quiet-model' });
  });

  test('a server that is off does not stop a choice, except by a clear name', async () => {
    const { save } = open(async () => { throw new Error('offline'); });
    await save({ 'default.ask.provider': 'ollama', 'default.ask.model': 'anything:4b' });
    await expect(save({ 'default.ask.model': 'nomic-embed-text' })).rejects.toMatchObject({ code: 'local_model_purpose' });
  });

  test('a question sent straight to an embedding model is refused too', async () => {
    const { call } = open();
    for (const [provider, model] of [['ollama', 'nomic-embed-text'], ['lmstudio', 'lab/quiet-model']]) {
      await expect(call('POST', '/api/models/test', { provider, model })).rejects.toMatchObject({ code: 'local_model_purpose' });
    }
  });

  test('downloading from the list leaves the models in use as they are', async () => {
    const { app, call } = open(async (input, init) => new URL(input instanceof Request ? input.url : input).pathname === '/api/pull'
      ? new Response('{"status":"success"}\n') : servers(input, init));
    await save(app);
    await call('POST', '/api/local-ai/runtime/ollama', { action: 'pull', consent: true, model: 'qwen3:4b', purpose: 'ask', use: false });
    let job: any;
    do { await Bun.sleep(5); ({ job } = await call('GET', '/api/local-ai/runtime/ollama')); } while (job.state === 'working');
    expect(job.state).toBe('done');
    expect(settingValues(app.store)['default.ask.model']).toBe('sample-chat:8b');
    async function save(target: typeof app) { target.store.setSetting('default.ask.model', 'sample-chat:8b'); }
  });
});

test('each server says what its models are for, how much they read and what they see', async () => {
  const { call } = open();
  const [ollama, studio] = await call('GET', '/api/local-providers');
  expect(ollama.models).toEqual([
    { id: 'sample-chat:8b', sizeBytes: 4_700_000_000, kind: 'chat', vision: true, maxContext: 131_072, contextBytes: 131_072 },
    { id: 'sample-vectors:latest', sizeBytes: 300_000_000, kind: 'embedding' },
  ]);
  expect(studio.models[1]).toEqual({ id: 'lab/writer', name: 'Lab Writer', kind: 'chat', vision: true, maxContext: 65_536, loaded: true, loadedContext: 16_384, context: 16_384 });
  const here = await call('GET', '/api/local-ai/machine');
  expect(here.usableBytes).toBeLessThan(here.memoryBytes);
});

test('only a clear name marks an embedding model', () => {
  for (const name of ['nomic-embed-text', 'embeddinggemma-2:270m-q8_0-text', 'bge-m3', 'all-minilm:l6-v2', 'intfloat/e5-large']) expect(kindFromName(name)).toBe('embedding');
  for (const name of ['qwen3:4b', 'gemma3:4b', 'phi3.5', 'google/gemma-3-4b', 'some5-model']) expect(kindFromName(name)).toBeUndefined();
  expect(parseOllamaFacts('nonsense')).toEqual({});
});

const machine = (gb: number, more: Partial<Machine> = {}): Machine => {
  const base = { platform: 'darwin', arch: 'arm64', cores: 10, memoryBytes: gb * GIB, freeBytes: gb * GIB * 0.4, diskFreeBytes: 500e9, apps: [], ...more };
  return { ...base, usableBytes: usableMemory(base) };
};

describe('memory fit', () => {
  const need = { sizeBytes: 4_700_000_000, contextBytes: 131_072 };

  test('free memory decides between now and later, and the computer decides what is too big', () => {
    expect(memoryFit(need, machine(36))).toEqual({ fit: 'now', bytes: 4_700_000_000 + 500_000_000 + 131_072 * 32_768, context: 32_768 });
    expect(memoryFit(need, machine(18, { freeBytes: 6.5e9 }))).toMatchObject({ fit: 'tight', context: SHORT_CONTEXT });
    expect(memoryFit(need, machine(18, { freeBytes: 4 * GIB }))).toMatchObject({ fit: 'close', context: SHORT_CONTEXT });
    expect(memoryFit({ sizeBytes: 42e9 }, machine(36)).fit).toBe('tooBig');
    expect(memoryFit({ ...need, maxContext: 4_096 }, machine(36)).context).toBe(4_096);
    expect(memoryFit(need, machine(36), 1e9).bytes).toBe(memoryFit(need, machine(36)).bytes + 1e9);
    expect(memoryFit({ sizeBytes: 300e6, kind: 'embedding' }, machine(8))).toEqual({ fit: 'now', bytes: 800_000_000 });
  });

  test('the GPU limit is about 13.3 GB on an 18 GB Mac, and a set limit wins', () => {
    expect(usableMemory(machine(18)) / GIB).toBeCloseTo(13.3, 1);
    expect(usableMemory(machine(18), 10_240)).toBe(10 * GIB);
    expect(usableMemory(machine(8))).toBe(4 * GIB);
  });

  test('macOS and Linux figures are read, and apps are added up with their helpers', () => {
    expect(parseVmStat('Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free: 10.\nPages active: 99.\nPages inactive: 20.\nPages speculative: 3.\nPages purgeable: 4.\n')).toBe(37 * 16_384);
    expect(parseVmStat('')).toBeUndefined();
    // An 18 GB Mac with everyday apps open, in pages of 16 kB. Its file cache is larger than its inactive pages.
    const busy = 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free: 6000.\nPages active: 420000.\nPages inactive: 180000.\nPages speculative: 4000.\nPages wired down: 160000.\nPages purgeable: 5000.\nFile-backed pages: 240000.\nPages occupied by compressor: 190000.\n';
    expect(parseVmStat(busy)).toBe(251_000 * 16_384);
    expect(parseReachable(busy, 18 * GIB)).toBe(18 * GIB - 350_000 * 16_384);
    expect(parseReachable('', 18 * GIB)).toBeUndefined();
    expect(parseMemInfo('MemTotal: 100 kB\nMemAvailable:   2048 kB\n')).toBe(2_097_152);
    expect(parseApps(' 400000 /Applications/Sample.app/Contents/MacOS/Sample\n 100000 /Applications/Sample.app/Contents/Frameworks/Sample Helper.app/Contents/MacOS/Sample Helper\n 900000 /usr/bin/other\n 1000 /Applications/Tiny.app/Contents/MacOS/Tiny\n'))
      .toEqual([{ name: 'Sample', bytes: 500_000 * 1024 }]);
  });
});

describe('recommendations', () => {
  test('a measured model is tight when it only just loads, and leaves room for the prompt cache before it fits', () => {
    const qwen = recommend('write', 'lmstudio', machine(18)).best!;
    const at = (freeBytes: number) => memoryFit({ sizeBytes: qwen.sizeBytes, context: 8_192, measured: qwen.test!.memory }, machine(18, { freeBytes })).fit;
    expect([at(4.01e9), at(5e9), at(6e9)]).toEqual(['close', 'tight', 'now']);
  });

  test('the pick for a large Mac is set up for both jobs it was tested for', () => {
    expect(recommend('write', 'lmstudio', machine(128)).best!.jobs).toEqual(['generate', 'ask']);
  });

  const profiles: [string, Machine, string | undefined, string | undefined][] = [
    ['8 GB, too little for any of them', machine(8), undefined, undefined],
    ['16 GB', machine(16), 'Qwen 3.5 4B', undefined],
    ['18 GB', machine(18), 'Qwen 3.5 4B', undefined],
    ['24 GB', machine(24), 'Qwen 3.5 9B', 'Qwen 3.5 4B'],
    ['18 GB with little free memory', machine(18, { freeBytes: 1 * GIB }), 'Qwen 3.5 4B', undefined],
    ['36 GB', machine(36), 'Qwen 3.5 9B', 'Qwen 3.5 4B'],
    ['64 GB', machine(64), 'Qwen 3.5 9B', 'Qwen 3.5 4B'],
    ['128 GB', machine(128), 'Qwen 4 35B', 'Qwen 3.5 9B'],
    ['18 GB with little disk', machine(18, { diskFreeBytes: 9e9 }), 'Qwen 3.5 4B', undefined],
    ['an Intel Mac', machine(16, { arch: 'x64' }), 'Qwen 3.5 4B', undefined],
    ['Linux', machine(32, { platform: 'linux', arch: 'x64' }), 'Qwen 3.5 9B', 'Qwen 3.5 4B'],
  ];
  for (const [name, specs, best, lighter] of profiles) {
    test(name, () => {
      const picks = recommend('write', 'lmstudio', specs);
      expect([picks.best?.name, picks.lighter?.name]).toEqual([best, lighter]);
      for (const pick of [picks.best, picks.lighter]) if (pick) expect(memoryFit({ sizeBytes: pick.sizeBytes, context: pick.context, measured: pick.test?.memory }, { ...specs, freeBytes: specs.memoryBytes }).fit).not.toMatch(/close|tooBig/);
      expect(recommend('related', 'ollama', specs).best?.name).toBe('EmbeddingGemma 2');
    });
  }

  test('a model that starts slowly is shown with its wait, and is never the pick', () => {
    const { best, lighter, slow } = recommend('write', 'lmstudio', machine(128));
    expect(slow).toMatchObject({ name: 'Muse Glimmer 1.5 30B', test: { firstWordSeconds: 31.4 } });
    expect([best!.slow, lighter!.slow]).toEqual([undefined, undefined]);
    expect(recommend('write', 'lmstudio', machine(18)).slow).toBeUndefined();
  });

  test('models that were not tested are in the list, never a pick, and say when they are too big', () => {
    const picks = [8, 16, 18, 24, 36, 64, 128].flatMap((gb) => (['ollama', 'lmstudio'] as const).flatMap((runtime) => Object.values(recommend('write', runtime, machine(gb)))));
    expect(picks.filter((pick) => typeof pick === 'object' && !pick.test)).toEqual([]);
    expect(recommend('write', 'ollama', machine(18))).toMatchObject({ best: { id: 'qwen3.5:4b' } });
    expect(recommend('write', 'ollama', machine(128))).toMatchObject({ best: { id: 'qwen4:35b-a3b' }, lighter: { id: 'qwen3.5:9b' } });
    const tooBig = (gb: number) => CURATED_LOCAL_MODELS.filter((item) => item.runtime === 'lmstudio' && memoryFit({ sizeBytes: item.sizeBytes }, machine(gb)).fit === 'tooBig').map((item) => item.name);
    expect(tooBig(128)).toEqual(['DeepSeek V4 Flash']);
    expect(tooBig(18)).toContain('Mistral 5 Nano Preview');
  });

  test('a full disk is said, an installed model needs no space', () => {
    const full = machine(18, { diskFreeBytes: 1e9 });
    expect(recommend('write', 'lmstudio', full)).toEqual({ none: 'disk' });
    expect(recommend('write', 'lmstudio', full, ['qwen/qwen3.5-4b']).best).toMatchObject({ context: 8_192, reasoning: 'off' });
    for (const item of RECOMMENDED_MODELS) for (const runtime of ['ollama', 'lmstudio'] as const) if (item[runtime]) expect(isSafePullModelName(runtime, item[runtime][0])).toBe(true);
  });
});

test('a better model is named only when the test clearly shows it', () => {
  const scored = (right: number) => ({ test: { answers: [right, 44] } }) as unknown as ModelPick;
  expect(betterThan(scored(39), scored(40))).toBeUndefined();
  expect(betterThan(scored(37), scored(41))).toBeDefined();
  expect(betterThan(undefined, scored(44))).toBeUndefined();
  expect(betterThan({}, scored(44))).toBeUndefined();
});

test('the speed check times a longer text of its own, and only for a local model', async () => {
  const asked: string[] = [];
  const { call } = open(async (input, init) => {
    if (new URL(input instanceof Request ? input.url : input).pathname !== '/v1/chat/completions') return servers(input, init);
    const text = JSON.stringify(JSON.parse(String(init!.body)).messages);
    asked.push(text);
    await Bun.sleep(5);
    const usage = { prompt_tokens: 20, completion_tokens: text.includes('kettle') ? 160 : 1, total_tokens: 180 };
    return JSON.parse(String(init!.body)).stream ? sse(chunk({ role: 'assistant', content: 'Water boils.' }), chunk({}, 'stop'), { ...chunk({}), choices: [], usage }, 'data: [DONE]\n\n')
      : Response.json({ id: 'c', object: 'chat.completion', created: 1, model: 'm', choices: [{ index: 0, message: { role: 'assistant', content: 'Water boils.' }, finish_reason: 'stop' }], usage });
  });
  const speeds = await call('POST', '/api/local-ai/speeds', { provider: 'lmstudio', model: 'lab/writer' });
  expect(asked).toHaveLength(2);
  expect(speeds).toEqual([{ provider: 'lmstudio', model: 'lab/writer', speed: expect.any(Number) }]);
  expect(await call('GET', '/api/local-ai/speeds')).toEqual(speeds);
  await expect(call('POST', '/api/local-ai/speeds', { provider: 'openai', model: 'any' })).rejects.toMatchObject({ code: 'invalid_request' });
});

describe('a model that cannot be loaded', () => {
  const refuses: Fetch = async (input, init) => {
    const path = new URL(input instanceof Request ? input.url : input).pathname;
    if (path === '/api/v1/models') return Response.json({ models: [{ key: 'lab/large', type: 'llm', size_bytes: 8_000_000_000 }] });
    if (path === '/api/v1/models/load') return Response.json({ error: { message: 'Failed to load model' } }, { status: 500 });
    return servers(input, init);
  };

  test('is explained by memory only when the figures agree', async () => {
    const load = (free?: number) => new LmStudio(refuses, undefined, async () => free).ready('http://localhost:1234/v1', 'lab/large', {}, AbortSignal.timeout(5_000));
    await expect(load(4e9)).rejects.toMatchObject({ code: 'local_memory_likely' });
    await expect(load(40e9)).rejects.toMatchObject({ code: 'local_load_failed' });
    await expect(load()).rejects.toMatchObject({ code: 'local_load_failed' });
  });

  test('one click downloads, keeps the settings, loads and only then uses the pick', async () => {
    const id = 'google/gemma-4-e4b-qat';
    let context: number | undefined;
    const { app, call } = open(async (input, init) => {
      const path = new URL(input instanceof Request ? input.url : input).pathname;
      if (path === '/api/v1/models/download') return Response.json({ status: 'already_downloaded' });
      if (path === '/api/v1/models/load') { context = JSON.parse(String(init!.body)).context_length; return Response.json({ status: 'loaded' }); }
      if (path === '/api/v1/models') return Response.json({ models: [{ key: id, type: 'llm', size_bytes: 6_100_000_000, loaded_instances: context ? [{ id, config: { context_length: context } }] : [] }] });
      return servers(input, init);
    });
    await call('POST', '/api/local-ai/runtime/lmstudio', { action: 'pull', consent: true, setup: true, model: id, purposes: ['generate', 'ask'] });
    let job: any;
    do { await Bun.sleep(5); ({ job } = await call('GET', '/api/local-ai/runtime/lmstudio')); } while (job.state === 'working');
    expect(job).toEqual({ state: 'done', model: id });
    expect(context).toBe(8_192);
    expect(modelSettings(app.store, 'lmstudio', id)).toEqual({ contextLength: 8_192, reasoning: 'off' });
    expect(settingValues(app.store)).toMatchObject({ 'default.ask.model': id, 'default.generate.model': id });
  });

  test('does not replace the model that worked before', async () => {
    const { app, call } = open(refuses);
    app.store.setSetting('default.ask.provider', 'ollama');
    app.store.setSetting('default.ask.model', 'sample-chat:8b');
    await call('POST', '/api/local-ai/runtime/lmstudio', { action: 'use', model: 'lab/large', purposes: ['ask', 'generate'] });
    let job: any;
    do { await Bun.sleep(5); ({ job } = await call('GET', '/api/local-ai/runtime/lmstudio')); } while (job.state === 'working');
    expect(job).toEqual({ state: 'failed', error: 'local_load_failed', model: 'lab/large', purposes: ['ask', 'generate'] });
    expect(settingValues(app.store)).toMatchObject({ 'default.ask.provider': 'ollama', 'default.ask.model': 'sample-chat:8b' });
  });
});
