import { afterEach, describe, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { BuiltinEmbeddings } from '../src/embeddings/builtin';
import { LumenError } from '../src/errors';
import {
  LOCAL_PROVIDERS,
  parseLmStudioModels,
  parseOllamaTags,
  parseOpenAIModels,
  probeLocal,
  setLocalBaseURL,
} from '../src/llm/local';
import {
  CURATED_LOCAL_MODELS,
  filterDiscoverableModels,
  filterInstalledModels,
  findInstalledModel,
  isLoopbackBaseURL,
  isSafeLocalModelId,
  isSafePullModelName,
} from '../src/local-ai/catalog';
import { LocalJobs, type LocalJob, type Progress } from '../src/local-ai/jobs';
import {
  canPull,
  classifyOllamaPhase,
  parseOllamaProgressLine,
  pullModel,
} from '../src/local-ai/model-pull';
import { RuntimeSetup } from '../src/local-ai/runtime-install';
import type { Fetch } from '../src/net/pinned-fetch';
import { localSetupRoutes } from '../src/server/local-setup-routes';
import { dispatch } from '../src/server/router';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { memoryKeychain, temporaryHome } from './helpers';

const ollama = LOCAL_PROVIDERS.find((provider) => provider.id === 'ollama')!;
const lmstudio = LOCAL_PROVIDERS.find((provider) => provider.id === 'lmstudio')!;

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

describe('local model discovery parsing', () => {
  test('parses Ollama tags with size, quantization, deduplication and unsafe-ID filtering', () => {
    const models = parseOllamaTags({
      models: [
        {
          name: 'qwen3:4b',
          size: 2_600_000_000,
          details: { parameter_size: '4B', family: 'qwen3', quantization_level: 'Q4_K_M' },
        },
        { name: 'qwen3:4b', size: 2_600_000_000 },
        { name: 'llama3:8b-cloud', size: 100 },
        { name: 'renamed:latest', size: 100, remote_host: 'https://ollama.com:443', remote_model: 'large:120b' },
        { name: '../etc/passwd', size: 100 },
        { name: 'bad model name', size: 100 },
        { name: 'nomic-embed-text:latest' },
      ],
    });
    expect(models).toEqual([
      { id: 'qwen3:4b', detail: '4B · qwen3 · Q4_K_M', build: 'Q4_K_M', sizeBytes: 2_600_000_000 },
      { id: 'nomic-embed-text:latest', detail: undefined },
    ]);
    expect(parseOllamaTags({ unexpected: true })).toBeNull();
  });

  test('parses LM Studio /api/v1/models with type, size, quantization and loaded state', () => {
    const models = parseLmStudioModels({
      models: [
        {
          key: 'qwen/qwen3-4b',
          type: 'llm',
          params_string: '4B',
          architecture: 'qwen3',
          size_bytes: 2_500_000_000,
          quantization: { name: 'Q4_K_M' },
          loaded_instances: [{ id: 'qwen/qwen3-4b' }],
        },
        {
          key: 'ggml-org/embeddinggemma-2-GGUF',
          type: 'embedding',
          size_bytes: 309_855_456,
          quantization: { name: 'Q8_0' },
          loaded_instances: [],
        },
        { key: 'evil/../model', type: 'llm' },
        { key: 'remote:cloud', type: 'llm' },
      ],
    });
    expect(models).toEqual([
      {
        id: 'qwen/qwen3-4b',
        detail: '4B · qwen3 · Q4_K_M',
        build: 'Q4_K_M',
        sizeBytes: 2_500_000_000,
        kind: 'chat',
        loaded: true,
      },
      {
        id: 'ggml-org/embeddinggemma-2-GGUF',
        detail: 'Q8_0',
        build: 'Q8_0',
        sizeBytes: 309_855_456,
        kind: 'embedding',
      },
    ]);
    expect(parseLmStudioModels({ data: [] })).toBeNull();
  });

  test('probeLocal uses LM Studio /api/v1/models when available and falls back to /v1/models', async () => {
    const nativeFetch: Fetch = async (input) => {
      const { pathname } = new URL(input instanceof Request ? input.url : input);
      if (pathname === '/api/v1/models') {
        return json({
          models: [
            { key: 'ibm/granite-4-micro', type: 'llm', params_string: '3B', size_bytes: 2_100_000_000 },
          ],
        });
      }
      return new Response('not found', { status: 404 });
    };
    expect(await probeLocal(lmstudio, 'http://localhost:1234/v1', nativeFetch)).toEqual({
      state: 'running',
      baseURL: 'http://localhost:1234/v1',
      models: [{ id: 'ibm/granite-4-micro', detail: '3B', sizeBytes: 2_100_000_000, kind: 'chat' }],
    });

    const fallbackFetch: Fetch = async (input) => {
      const { pathname } = new URL(input instanceof Request ? input.url : input);
      if (pathname === '/v1/models') {
        return json({ data: [{ id: 'qwen/qwen3-4b' }, { id: 'bad..id' }, { id: 'qwen/qwen3-4b' }] });
      }
      return new Response('not found', { status: 404 });
    };
    expect(await probeLocal(lmstudio, 'http://localhost:1234/v1', fallbackFetch)).toEqual({
      state: 'running',
      baseURL: 'http://localhost:1234/v1',
      models: [{ id: 'qwen/qwen3-4b' }],
    });
  });

  test('parseOpenAIModels filters unsafe IDs and deduplicates', () => {
    expect(parseOpenAIModels({
      data: [{ id: 'llama3.2' }, { id: 'llama3.2' }, { id: 'foo:cloud' }, { id: 'a b' }],
    })).toEqual([{ id: 'llama3.2' }]);
    expect(parseOpenAIModels(null)).toBeNull();
  });
});

describe('safe local model-name and endpoint validation', () => {
  test('every curated local model satisfies strict validation rules', () => {
    const chat = (runtime: string) => CURATED_LOCAL_MODELS.filter((item) => item.runtime === runtime && item.purposes.includes('ask'));
    expect([chat('lmstudio').length, chat('ollama').length]).toEqual([21, 15]);
    expect(new Set(CURATED_LOCAL_MODELS.map((item) => `${item.runtime} ${item.id}`)).size).toBe(CURATED_LOCAL_MODELS.length);
    for (const item of CURATED_LOCAL_MODELS) {
      expect(canPull(item.runtime, item.id)).toBe(true);
      expect(isSafePullModelName(item.runtime, item.id)).toBe(true);
      expect(isSafeLocalModelId(item.id)).toBe(true);
      expect(item.sizeBytes).toBeGreaterThan(0);
      expect(item.purposes.length).toBeGreaterThan(0);
    }
  });

  test('accepts valid runtime slugs and rejects traversal, cloud proxies and shell/URL payloads', () => {
    expect(canPull('ollama', 'qwen3:0.6b')).toBe(true);
    expect(canPull('ollama', 'nomic-embed-text')).toBe(true);
    expect(canPull('lmstudio', 'ibm/granite-4-micro')).toBe(true);
    expect(canPull('lmstudio', 'ggml-org/embeddinggemma-2-GGUF')).toBe(true);

    const invalidBoth = [
      '',
      '   ',
      42,
      null,
      '../etc/passwd',
      'model..name',
      'qwen3:4b-cloud',
      'llama3:cloud',
      'qwen3:4b;rm -rf /',
      '$(whoami)',
      'https://example.com/model',
      'model name',
      'model\nline2',
      'a'.repeat(120),
    ];
    for (const bad of invalidBoth) {
      expect(canPull('ollama', bad)).toBe(false);
      expect(canPull('lmstudio', bad)).toBe(false);
    }
    // Ollama pull rejects path slashes; LM Studio pull rejects colons and multi-slash paths.
    expect(canPull('ollama', 'org/model')).toBe(false);
    expect(canPull('lmstudio', 'org/repo/extra')).toBe(false);
    expect(canPull('lmstudio', 'model:tag')).toBe(false);
    expect(isSafeLocalModelId('foo/../bar')).toBe(false);
    expect(isSafeLocalModelId('model-cloud')).toBe(false);
  });

  test('loopback check allows only local loopback hosts', () => {
    expect(isLoopbackBaseURL('http://localhost:11434/v1')).toBe(true);
    expect(isLoopbackBaseURL('http://127.0.0.1:1234/v1')).toBe(true);
    expect(isLoopbackBaseURL('http://[::1]:11434/v1')).toBe(true);
    expect(isLoopbackBaseURL('http://192.168.1.42:11434/v1')).toBe(false);
    expect(isLoopbackBaseURL('ftp://localhost:11434/v1')).toBe(false);
    expect(isLoopbackBaseURL('https://example.com/v1')).toBe(false);
    expect(isLoopbackBaseURL('not a url')).toBe(false);
  });
});

describe('curated discovery search and installed matching', () => {
  test('filters curated models by runtime, purpose and multi-word query', () => {
    const ollamaEmbed = filterDiscoverableModels('ollama', { purpose: 'embeddings' });
    expect(ollamaEmbed.length).toBeGreaterThanOrEqual(2);
    expect(ollamaEmbed.every((item) => item.runtime === 'ollama' && item.purposes.includes('embeddings'))).toBe(true);

    const qwen4b = filterDiscoverableModels('ollama', { query: 'qwen 4b', purpose: 'generate' });
    expect(qwen4b.map((item) => item.id)).toEqual(['qwen3.5:4b']);

    const nemotron = filterDiscoverableModels('lmstudio', { query: 'nemotron super' });
    expect(nemotron.map((item) => item.id)).toEqual(['nvidia/nemotron-3.5-super-vl']);
  });

  test('lists what was tested first, and nothing old or without a free licence', () => {
    for (const runtime of ['ollama', 'lmstudio'] as const) {
      const names = filterDiscoverableModels(runtime, { purpose: 'ask' }).map((item) => item.name);
      expect(names.slice(0, 5)).toEqual(['Qwen 4 35B', 'Qwen 3.5 9B', 'Qwen 3.5 4B', 'Gemma 4 E4B', 'Muse Glimmer 1.5 30B']);
      expect(names.filter((name) => /Qwen 3 |Llama|Gemma 3|Mistral 7B|Granite|GPT|MiniMax/i.test(name))).toEqual([]);
    }
  });

  test('a model Lumen leaves out is never listed, offered or downloaded, also when its files are there', () => {
    const files = ['someone/Loyal-Puli-30B-Instruct-GGUF', 'loyal_puli-30b-q4_k_m', 'loyalpuli:30b'];
    expect(parseOllamaTags({ models: [...files, 'my-own-model:latest'].map((name) => ({ name })) })?.map((item) => item.id)).toEqual(['my-own-model:latest']);
    expect(parseOpenAIModels({ data: [...files, 'my-own-model'].map((id) => ({ id })) })).toEqual([{ id: 'my-own-model' }]);
    expect(parseLmStudioModels({ models: [
      ...files.map((key) => ({ key, type: 'llm' })), { key: 'someone/renamed-30b', display_name: 'Loyal Puli 30B', type: 'llm' }, { key: 'someone/puli-herding-7b', type: 'llm' },
    ] })?.map((item) => item.id)).toEqual(['someone/puli-herding-7b']);
    for (const runtime of ['ollama', 'lmstudio'] as const) {
      expect(filterDiscoverableModels(runtime, { query: 'puli' })).toEqual([]);
      for (const file of files) expect(canPull(runtime, file)).toBe(false);
    }
  });

  test('matches installed models across Ollama implicit :latest tags and LM Studio prefixes', () => {
    const ollamaInstalled = [{ id: 'nomic-embed-text:latest' }, { id: 'qwen3:4b' }];
    expect(findInstalledModel('ollama', ollamaInstalled, 'nomic-embed-text')?.id).toBe('nomic-embed-text:latest');
    expect(findInstalledModel('ollama', ollamaInstalled, 'QWEN3:4B')?.id).toBe('qwen3:4b');
    expect(findInstalledModel('ollama', ollamaInstalled, 'mistral:7b')).toBeUndefined();

    const lmInstalled = [{ id: 'lmstudio-community/qwen3-4b' }, { id: 'ibm/granite-4-micro' }];
    expect(findInstalledModel('lmstudio', lmInstalled, 'granite-4-micro')?.id).toBe('ibm/granite-4-micro');

    expect(filterInstalledModels([
      { id: 'qwen3:4b', detail: '4B · qwen3', kind: 'chat' },
      { id: 'nomic-embed-text:latest', detail: '137M · nomic', kind: 'embedding' },
    ], 'embed').map((item) => item.id)).toEqual(['nomic-embed-text:latest']);
  });
});

describe('download progress, cancellation and error states', () => {
  test('classifies and parses Ollama progress NDJSON lines safely', () => {
    expect(classifyOllamaPhase('pulling manifest')).toBe('preparing');
    expect(classifyOllamaPhase('pulling abc123')).toBe('downloading');
    expect(classifyOllamaPhase('verifying sha256 digest')).toBe('verifying');
    expect(classifyOllamaPhase('writing manifest')).toBe('verifying');
    expect(classifyOllamaPhase('success')).toBe('loading');
    expect(classifyOllamaPhase(undefined)).toBeUndefined();

    expect(parseOllamaProgressLine(JSON.stringify({
      status: 'pulling d1', digest: 'sha256:1', completed: 50, total: 100,
    }))).toEqual({
      status: 'pulling d1', digest: 'sha256:1', completed: 50, total: 100, phase: 'downloading', done: false,
    });
    expect(parseOllamaProgressLine(JSON.stringify({ status: 'success' })).done).toBe(true);

    for (const bad of ['not-json', JSON.stringify({ error: 'file does not exist' }), JSON.stringify({ completed: -1 })]) {
      expect(() => parseOllamaProgressLine(bad)).toThrow(LumenError);
    }
  });

  test('pullModel streams multi-layer Ollama progress, transitions phases and handles stream failures', async () => {
    const reports: Progress[] = [];
    const lines = [
      JSON.stringify({ status: 'pulling manifest' }),
      JSON.stringify({ status: 'pulling layer1', digest: 'd1', completed: 25, total: 100 }),
      JSON.stringify({ status: 'pulling layer2', digest: 'd2', completed: 50, total: 100 }),
      JSON.stringify({ status: 'pulling layer1', digest: 'd1', completed: 100, total: 100 }),
      JSON.stringify({ status: 'verifying sha256 digest' }),
      JSON.stringify({ status: 'success' }),
    ].join('\n') + '\n';

    const okFetch: Fetch = async (input) => {
      const { pathname } = new URL(input instanceof Request ? input.url : input);
      if (pathname === '/api/pull') {
        return new Response(lines, { status: 200, headers: { 'content-type': 'application/x-ndjson' } });
      }
      if (pathname === '/api/show') return json({ capabilities: ['completion'] });
      return new Response('not found', { status: 404 });
    };

    const result = await pullModel(
      'ollama',
      'http://localhost:11434/v1',
      'qwen3:4b',
      'generate',
      { signal: new AbortController().signal, report: (progress) => reports.push(progress) },
      okFetch
    );
    expect(result).toBe('qwen3:4b');
    expect(reports[0]).toEqual({ completed: 0, phase: 'preparing', model: 'qwen3:4b' });
    expect(reports.some((item) => item.phase === 'downloading' && item.completed === 150 && item.total === 200)).toBe(true);
    expect(reports.some((item) => item.phase === 'verifying' && item.completed === 150 && item.total === 200)).toBe(true);
    expect(reports.at(-1)?.phase).toBe('loading');

    // Capability mismatch rejects with local_model_purpose.
    await expect(pullModel(
      'ollama',
      'http://localhost:11434/v1',
      'qwen3:4b',
      'embeddings',
      { signal: new AbortController().signal, report: () => {} },
      okFetch
    )).rejects.toMatchObject({ code: 'local_model_purpose' });

    // Stream error rejects with local_model_request_failed without echoing server message.
    const errorFetch: Fetch = async () =>
      new Response(`${JSON.stringify({ error: 'manifest unknown: secret detail' })}\n`, { status: 200 });
    await expect(pullModel(
      'ollama',
      'http://localhost:11434/v1',
      'qwen3:4b',
      'generate',
      { signal: new AbortController().signal, report: () => {} },
      errorFetch
    )).rejects.toMatchObject({ code: 'local_model_request_failed' });
  });

  test('LocalJobs tracks initial model/phase, blocks concurrent jobs and handles cancellation and errors', async () => {
    const finished = Promise.withResolvers<LocalJob>();
    const gate = Promise.withResolvers<void>();
    const jobs = new LocalJobs((_, state) => finished.resolve(state));
    cleanups.push(() => jobs.close());

    const started = jobs.start('ollama', async (job) => {
      await gate.promise;
      job.report({ completed: 50, total: 100, phase: 'downloading' });
      await new Promise((_, reject) => {
        if (job.signal.aborted) {
          reject(new Error('aborted'));
          return;
        }
        job.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      });
      return 'qwen3:4b';
    }, { model: 'qwen3:4b', phase: 'preparing' });

    expect(started).toEqual({
      state: 'working',
      progress: { completed: 0, phase: 'preparing', model: 'qwen3:4b' },
    });
    expect(() => jobs.start('ollama', async () => undefined)).toThrow(LumenError);
    gate.resolve();
    await Bun.sleep(0);
    expect(jobs.status('ollama')).toEqual({
      state: 'working',
      progress: { completed: 50, total: 100, phase: 'downloading', model: 'qwen3:4b' },
    });

    jobs.cancel('ollama');
    expect(await finished.promise).toEqual({ state: 'cancelled' });

    const failed = Promise.withResolvers<LocalJob>();
    const failingJobs = new LocalJobs((_, state) => failed.resolve(state));
    cleanups.push(() => failingJobs.close());
    failingJobs.start('ollama', async () => {
      throw new LumenError('local_model_request_failed', 502);
    }, { model: 'qwen3:4b', phase: 'preparing' });
    expect(await failed.promise).toEqual({ state: 'failed', error: 'local_model_request_failed', model: 'qwen3:4b' });
  });

  test('a download without a connection says so, and never repeats the server text', () => {
    const line = JSON.stringify({ error: 'pull model manifest: Get "https://registry.example/v2/": dial tcp: lookup registry.example: no such host' });
    expect(() => parseOllamaProgressLine(line)).toThrow('local_download_offline');
    expect(() => parseOllamaProgressLine(JSON.stringify({ error: 'pull model manifest: file does not exist' }))).toThrow('local_model_request_failed');
  });

  test('setup routes enforce model validation, loopback restriction, consent and job cancellation', async () => {
    const { home, cleanup } = temporaryHome();
    const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
    const finished = Promise.withResolvers<LocalJob>();
    const jobs = new LocalJobs((_, state) => finished.resolve(state));
    cleanups.push(cleanup, app.close, () => jobs.close());

    const routes = localSetupRoutes(app.store, new BuiltinEmbeddings(home), new RuntimeSetup(home), jobs, async (_input, init) => {
      await new Promise((_, reject) => {
        if (init?.signal?.aborted) {
          reject(new Error('aborted'));
          return;
        }
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      });
      return new Response(null, { status: 200 });
    });

    const post = (body: object) => dispatch(routes, new Request('http://lumen.test/api/local-ai/runtime/ollama', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }));

    await expect(post({ action: 'pull', consent: true, model: '../escape', purpose: 'generate' }))
      .rejects.toMatchObject({ code: 'local_model_name' });
    await expect(post({ action: 'pull', consent: true, model: 'qwen3:4b-cloud', purpose: 'generate' }))
      .rejects.toMatchObject({ code: 'local_model_name' });
    await expect(post({ action: 'use', model: '../escape', purpose: 'generate' }))
      .rejects.toMatchObject({ code: 'local_model_name' });
    await expect(post({ action: 'pull', model: 'qwen3:4b', purpose: 'generate' }))
      .rejects.toMatchObject({ code: 'local_consent_required' });

    // Start a pull and cancel it via DELETE /api/local-ai/jobs/ollama.
    const started = await post({ action: 'pull', consent: true, model: 'qwen3:4b', purpose: 'generate' });
    expect(started).toEqual({
      state: 'working',
      progress: { completed: 0, phase: 'preparing', model: 'qwen3:4b', purposes: ['generate'] },
    });
    await dispatch(routes, new Request('http://lumen.test/api/local-ai/jobs/ollama', { method: 'DELETE' }));
    expect(await finished.promise).toEqual({ state: 'cancelled' });

    // Non-loopback LAN addresses are rejected for pull/use operations.
    setLocalBaseURL(app.store, ollama, 'http://192.168.1.50:11434/v1');
    await expect(post({ action: 'pull', consent: true, model: 'qwen3:4b', purpose: 'generate' }))
      .rejects.toMatchObject({ code: 'local_loopback_required' });
  });

  test('new Local AI discovery and download i18n keys exist in English and Vietnamese', () => {
    const keys = [
      'local.downloadPercent',
      'local.phase.preparing',
      'local.phase.downloading',
      'local.phase.verifying',
      'local.phase.loading',
      'local.healthErrorHint',
      'local.noMatchingModels',
      'local.installed',
      'local.downloadAction',
      'local.useAction',
      'local.manageModels',
      'local.refreshModels',
    ] as const;
    for (const key of keys) {
      expect(en[key]).toBeTruthy();
      expect(vi[key]).toBeTruthy();
    }
  });
});
