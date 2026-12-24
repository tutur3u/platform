import { afterEach, describe, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { LOCAL_PROVIDERS, localGenerator, setLocalBaseURL } from '../src/llm/local';
import { LmStudio } from '../src/local-ai/lm-studio';
import { fits, guardLimit, MemoryGuard, memoryFor, type MemoryNow, tightFrom } from '../src/local-ai/memory-guard';
import { saveModelSettings } from '../src/local-ai/model-settings';
import { OllamaRun } from '../src/local-ai/ollama-run';
import type { Fetch } from '../src/net/pinned-fetch';
import { memoryRoutes } from '../src/server/memory-routes';
import { dispatch } from '../src/server/router';
import { fakeStudio, MODEL, openWith } from './fake-lm-studio';
import { memoryKeychain, temporaryHome } from './helpers';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const GIB = 1024 ** 3;
const HERE = 'http://127.0.0.1:1234/v1';
const mac = (freeGb: number, memoryGb = 64): MemoryNow => ({ platform: 'darwin', arch: 'arm64', memoryBytes: memoryGb * GIB, usableBytes: memoryGb * 0.74 * GIB, freeBytes: freeGb * GIB });
const signal = () => AbortSignal.timeout(5_000);
const estimating = (command: ReturnType<typeof fakeStudio>['command'], bytes: (context: number) => number, allowed = true) =>
  ({ ...command, estimate: async (_model: string, settings: { contextLength?: number }) => ({ bytes: bytes(settings.contextLength ?? 0), allowed }) });

function setup(free: number | MemoryNow, fake = fakeStudio(), command?: ReturnType<typeof fakeStudio>['command'], fetcher: Fetch = fake.fetcher) {
  const app = openWith(fetcher, cleanup);
  const guard = new MemoryGuard(app.store, async () => typeof free === 'number' ? mac(free) : free);
  const studio = new LmStudio(fetcher, command, undefined, guard);
  const routes = memoryRoutes(app.store, studio, guard, fetcher);
  const call = async (method: string, path: string, body?: object) => await dispatch(routes, new Request(`http://lumen.test${path}`, {
    method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
  })) as any;
  return { app, guard, studio, call, state: fake.state };
}

/** Ollama with one stored model of 6 GB, loaded or not. */
function fakeOllama(loaded = false) {
  const state = { loaded, paths: [] as string[], bodies: [] as any[] };
  const fetcher: Fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.port !== '11434') throw new Error('offline');
    state.paths.push(url.pathname);
    if (url.pathname === '/api/tags') return Response.json({ models: [{ name: 'small:latest', size: 6 * GIB }] });
    if (url.pathname === '/api/show') return Response.json({ capabilities: ['completion'] });
    if (url.pathname === '/api/ps') return Response.json({ models: state.loaded ? [{ name: 'small:latest', size: 7 * GIB, context_length: 8_192, expires_at: '2026-12-24T14:05:00Z' }] : [] });
    if (url.pathname === '/api/generate') {
      const body = JSON.parse(String(init?.body));
      state.bodies.push(body);
      state.loaded = body.keep_alive !== 0;
      return Response.json({ done: true });
    }
    return new Response('', { status: 404 });
  };
  return { state, fetcher };
}

describe('memory guard', () => {
  test('each level gives its own limit', () => {
    const now = mac(20);
    expect(guardLimit('off', null, now)).toBeNull();
    expect(guardLimit('relaxed', null, now)).toBe(now.usableBytes);
    expect(guardLimit('balanced', null, now)).toBe(20 * GIB);
    expect(guardLimit('strict', null, now)).toBe(12 * GIB);
    expect(guardLimit('strict', null, mac(1, 8))).toBe(0);
    expect(guardLimit('custom', 5 * GIB, now)).toBe(5 * GIB);
    expect(guardLimit('balanced', null, undefined)).toBeNull();
  });

  test('uses the engine first, then a measurement, and a rough estimate only when the file alone is too big', async () => {
    const load = { model: MODEL, sizeBytes: 15_690_000_000, context: 32_768 };
    expect(await memoryFor({ ...load, estimate: async () => ({ bytes: 9, allowed: true }) })).toMatchObject({ bytes: 9, source: 'engine' });
    expect(await memoryFor({ ...load, estimate: async () => { throw new Error('no'); } })).toMatchObject({ source: 'measured' });
    const rough = await memoryFor({ model: 'other/model', sizeBytes: 5 * GIB, context: 32_768 });
    expect(rough!.source).toBe('estimate');
    expect(fits(rough, 5.5 * GIB)).toBe(true);
    expect(fits(rough, 4 * GIB)).toBe(false);
    // Lumen cannot judge what it knows nothing about.
    expect(fits(await memoryFor({ model: 'other/model', context: 8_192 }), 1)).toBe(true);
    expect(fits(await memoryFor({ ...load, estimate: async () => ({ bytes: 1, allowed: false }) }), 100 * GIB)).toBe(false);
  });

  test('refuses before anything is loaded, tries a shorter context first, and can be switched off', async () => {
    const fake = fakeStudio();
    const { guard, studio, state } = setup(10, fake, estimating(fake.command, () => 12 * GIB));
    await expect(studio.ready(HERE, MODEL, {}, signal())).rejects.toMatchObject({ code: 'local_guard' });
    expect(state.loads).toEqual([]);
    await guard.save({ level: 'off' });
    await studio.ready(HERE, MODEL, {}, signal());
    expect(state.loads).toHaveLength(1);

    const second = fakeStudio();
    const shorter = setup(10, second, estimating(second.command, (context) => context > 16_384 ? 12 * GIB : 9 * GIB));
    expect((await shorter.studio.ready(HERE, MODEL, {}, signal()))!.loaded[0]!.context).toBe(16_384);
    expect(second.state.loads.map((load) => load.context_length)).toEqual([16_384]);
  });

  test('a refused reload goes back to the settings that worked', async () => {
    const fake = fakeStudio({ loaded: 8_192 });
    const { studio, state } = setup(10, fake, estimating(fake.command, (context) => context > 8_192 ? 12 * GIB : 9 * GIB));
    await expect(studio.reload(HERE, MODEL, { contextLength: 65_536 }, {}, signal())).rejects.toMatchObject({ code: 'local_guard' });
    expect(state.context).toBe(8_192);
  });

  test('leaves a server on another computer alone', async () => {
    const { guard } = setup(1);
    await guard.allow('http://192.168.1.20:1234/v1', { model: MODEL, sizeBytes: 90 * GIB, context: 8_192 });
    await expect(guard.allow(HERE, { model: MODEL, sizeBytes: 90 * GIB, context: 8_192 })).rejects.toMatchObject({ code: 'local_guard' });
  });

  test('saves a level, keeps the custom amount, and refuses a bad one', async () => {
    const { call } = setup(20);
    expect(await call('GET', '/api/local-ai/guard')).toEqual({ level: 'balanced', customBytes: null, limitBytes: 20 * GIB, tightBytes: null });
    expect(await call('PUT', '/api/local-ai/guard', { level: 'custom', customBytes: 6 * GIB })).toEqual({ level: 'custom', customBytes: 6 * GIB, limitBytes: 6 * GIB, tightBytes: null });
    expect(await call('PUT', '/api/local-ai/guard', { level: 'strict' })).toEqual({ level: 'strict', customBytes: 6 * GIB, limitBytes: 12 * GIB, tightBytes: null });
    for (const body of [{ level: 'max' }, { level: 'custom' }, { level: 'custom', customBytes: 1_000 }, { level: 'custom', customBytes: '6' }]) {
      await expect(call('PUT', '/api/local-ai/guard', body)).rejects.toMatchObject({ code: 'invalid_request' });
    }
  });

  test('the check says what is needed, what is free and what else would work', async () => {
    const fake = fakeStudio();
    const { call } = setup(10, fake, estimating(fake.command, (context) => context > 8_192 ? 12 * GIB : 9 * GIB));
    const asked = { provider: 'lmstudio', model: MODEL, context: 32_768 };
    expect(await call('POST', '/api/local-ai/guard/check', asked)).toMatchObject({
      allowed: false, needBytes: 12 * GIB, availableBytes: 10 * GIB, source: 'engine', context: 32_768, loaded: [], shorterContext: 8_192,
      smaller: { provider: 'lmstudio', installed: false },
    });
    expect(await call('POST', '/api/local-ai/guard/check', { ...asked, context: 8_192 })).toMatchObject({ allowed: true, shorterContext: null, smaller: null });
    await expect(call('POST', '/api/local-ai/guard/check', { ...asked, context: -1 })).rejects.toMatchObject({ code: 'invalid_request' });
    expect(await call('POST', '/api/local-ai/guard/check', { provider: 'lmstudio', model: 'nobody/knows-it' })).toMatchObject({ allowed: true, needBytes: null, source: null });
  });

  test('lists and unloads what is in memory on both servers', async () => {
    const studio = setup(10, fakeStudio({ loaded: 32_768 }));
    const [shown] = await studio.call('GET', '/api/local-ai/loaded');
    expect(shown).toMatchObject({ provider: 'lmstudio', model: MODEL, bytes: null, context: 32_768, unloadsAt: null });
    expect(shown.aboutBytes).toBeGreaterThan(15 * GIB);
    // Already loaded, so it has what it needs.
    expect(await studio.call('POST', '/api/local-ai/guard/check', { provider: 'lmstudio', model: MODEL })).toMatchObject({ allowed: true });
    expect(await studio.call('POST', '/api/local-ai/unload', { provider: 'lmstudio', model: MODEL })).toEqual([]);
    expect(studio.state.unloads).toBe(1);

    const ollama = fakeOllama(true);
    const other = setup(1, undefined, undefined, ollama.fetcher);
    expect(await other.call('GET', '/api/local-ai/loaded')).toEqual([{ provider: 'ollama', model: 'small:latest', bytes: 7 * GIB, aboutBytes: 7 * GIB, context: 8_192, lumenContext: null, unloadsAt: '2026-12-24T14:05:00Z' }]);
    expect(await other.call('POST', '/api/local-ai/guard/check', { provider: 'ollama', model: 'small:latest' })).toMatchObject({ allowed: true });
    expect(await other.call('POST', '/api/local-ai/unload', { provider: 'ollama', model: 'small:latest' })).toEqual([]);
    expect(ollama.state.bodies).toEqual([{ model: 'small:latest', keep_alive: 0, stream: false }]);
    setLocalBaseURL(other.app.store, LOCAL_PROVIDERS.find((item) => item.id === 'ollama')!, 'http://192.168.1.20:11434/v1');
    expect(await other.call('GET', '/api/local-ai/loaded')).toEqual([]);
    await expect(other.call('POST', '/api/local-ai/unload', { provider: 'ollama', model: 'small:latest' })).rejects.toMatchObject({ code: 'local_loopback_required' });
  });

  test('a model Lumen leaves out is not shown among those in memory', async () => {
    const loaded: Fetch = async (input) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.port !== '11434') throw new Error('offline');
      const models = [{ name: 'small:latest', size: GIB }, { name: 'loyal-puli:30b', size: GIB }];
      return url.pathname === '/api/tags' || url.pathname === '/api/ps' ? Response.json({ models }) : Response.json({ capabilities: ['completion'] });
    };
    const { call } = setup(10, undefined, undefined, loaded);
    expect((await call('GET', '/api/local-ai/loaded')).map((item: { model: string }) => item.model)).toEqual(['small:latest']);
  });

  test('a question reaches Ollama only when its model fits', async () => {
    const { state, fetcher } = fakeOllama();
    const { home, cleanup: remove } = temporaryHome();
    const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: fetcher, localMemory: async () => mac(4) });
    cleanup.push(remove, app.close);
    app.store.createRecords(app.store.listCollections()[0]!.id, [{ title: 'Tide table' }]);
    saveModelSettings(app.store, 'ollama', 'small:latest', {});
    await expect(app.generation.ask({ provider: 'ollama', model: 'small:latest', question: 'Tide?' })).rejects.toMatchObject({ code: 'local_guard' });
    expect(state.paths).not.toContain('/api/generate');
    expect(state.paths).not.toContain('/v1/chat/completions');
  });

  describe('on an 18 GB Mac with everyday apps open', () => {
    // 3 GB can be handed over at once. macOS could free 12.3 GB by pushing the other apps aside.
    const busy: MemoryNow = { platform: 'darwin', arch: 'arm64', memoryBytes: 18 * GIB, usableBytes: 13.3 * GIB, freeBytes: 3 * GIB, reachableBytes: 12.3 * GIB };

    test('Balanced loads a small model with a warning, and still refuses one that cannot fit', async () => {
      expect(guardLimit('balanced', null, busy)).toBe(Math.round(12.3 * GIB));
      expect(tightFrom('balanced', busy, guardLimit('balanced', null, busy))).toBe(3 * GIB);
      expect(tightFrom('balanced', { ...busy, freeBytes: 13 * GIB }, 12 * GIB)).toBeNull();
      const guard = new MemoryGuard(setup(1).app.store, async () => busy);
      const small = { model: 'qwen/qwen3.5-4b', sizeBytes: 3_400_000_000, context: 8_192 };
      await guard.allow(HERE, small);
      await expect(guard.allow(HERE, small, true)).rejects.toMatchObject({ code: 'local_guard' });
      await expect(guard.allow(HERE, { model: 'other/large', sizeBytes: 15 * GIB, context: 8_192 })).rejects.toMatchObject({ code: 'local_guard' });
      await guard.save({ level: 'strict' });
      await expect(guard.allow(HERE, small)).rejects.toMatchObject({ code: 'local_guard' });
    });

    test('its own long context gives way first, and a chosen one is kept', async () => {
      const fake = fakeStudio();
      const small = estimating(fake.command, (context) => context > 8_192 ? 5 * GIB : 4 * GIB);
      expect((await setup(busy, fake, small).studio.ready(HERE, MODEL, {}, signal()))!.loaded[0]!.context).toBe(8_192);
      const other = fakeStudio();
      const chosen = setup(busy, other, estimating(other.command, () => 5 * GIB));
      expect((await chosen.studio.ready(HERE, MODEL, { contextLength: 32_768 }, signal()))!.loaded[0]!.context).toBe(32_768);
      expect(await setup(busy, fakeStudio(), small).call('POST', '/api/local-ai/guard/check', { provider: 'lmstudio', model: MODEL, context: 32_768 })).toMatchObject({ allowed: true, tight: true });
    });
  });

  test('a model in memory is never refused, whatever the level says', async () => {
    const fake = fakeStudio({ loaded: 32_768 });
    const { guard, studio, state } = setup(1, fake, estimating(fake.command, () => 90 * GIB, false));
    await guard.save({ level: 'strict' });
    expect((await studio.ready(HERE, MODEL, {}, signal()))!.loaded[0]!.context).toBe(32_768);
    expect(state.loads).toEqual([]);
    const ollama = fakeOllama(true);
    const run = new OllamaRun(ollama.fetcher, guard);
    expect(await run.ready('http://127.0.0.1:11434/v1', 'small', {}, signal())).toBe(8_192);
    ollama.state.loaded = false;
    await expect(run.ready('http://127.0.0.1:11434/v1', 'small', {}, signal())).rejects.toMatchObject({ code: 'local_guard' });
  });

  test('"Load anyway" counts once, and only for the person who pressed it', async () => {
    const { state, fetcher } = fakeOllama();
    const { home, cleanup: remove } = temporaryHome();
    const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: fetcher, localMemory: async () => mac(4) });
    cleanup.push(remove, app.close);
    const run = async (body: object) => {
      const call = (method: string, sent?: object) => dispatch(app.routes, new Request('http://lumen.test/api/local-ai/runtime/ollama', {
        method, ...(sent ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(sent) } : {}) })) as Promise<any>;
      await call('POST', { model: 'small:latest', purposes: ['ask'], ...body });
      for (;;) { const { job } = await call('GET'); if (job.state !== 'working') return job; await Bun.sleep(5); }
    };
    expect(await run({ action: 'use' })).toMatchObject({ state: 'failed', error: 'local_guard' });
    expect(state.loaded).toBe(false);
    // What Lumen does by itself asks the same way as a question and has no way to skip the check.
    const background = localGenerator(LOCAL_PROVIDERS.find((item) => item.id === 'ollama')!, app.store, fetcher, undefined, undefined, new MemoryGuard(app.store, async () => mac(4)));
    await expect((async () => { const write = await background.prepareText!('small:latest'); return write({ system: 's', messages: [{ role: 'user', content: 'q' }], signal: signal() }); })()).rejects.toMatchObject({ code: 'local_guard' });
    expect(await run({ action: 'load', anyway: true })).toMatchObject({ state: 'done' });
    expect(state.loaded).toBe(true);
    expect(app.store.getSetting('default.ask.model')).toBeFalsy();
    expect(await run({ action: 'use' })).toMatchObject({ state: 'done' });
    state.loaded = false;
    expect(await run({ action: 'use' })).toMatchObject({ state: 'failed', error: 'local_guard' });
  });
});
