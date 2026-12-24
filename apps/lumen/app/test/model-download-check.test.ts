import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { BuiltinEmbeddings } from '../src/embeddings/builtin';
import { LocalJobs } from '../src/local-ai/jobs';
import { isLeftOut, leastFor } from '../src/local-ai/catalog';
import { atLeast, diskNeeded, hasDiskFor, ollamaFrom, ollamaMissing } from '../src/local-ai/download-check';
import { modelsFree } from '../src/local-ai/machine';
import { memoryFit } from '../src/local-ai/memory-fit';
import { recommend } from '../src/local-ai/recommendations';
import { RECOMMENDED_MODELS } from '../src/local-ai/recommended-models';
import { RuntimeSetup } from '../src/local-ai/runtime-install';
import type { Fetch } from '../src/net/pinned-fetch';
import { localSetupRoutes } from '../src/server/local-setup-routes';
import { dispatch } from '../src/server/router';
import { settingValues } from '../src/settings';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { firstModel } from '../src/ui/lib/model-list';
import { memoryKeychain, temporaryHome } from './helpers';

const save = (store: ReturnType<typeof openApp>['store'], job: string, provider: string, model: string) => { store.setSetting(`default.${job}.provider`, provider); store.setSetting(`default.${job}.model`, model); };
const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

/** Both apps with nothing in them, or with the models named. Downloads finish at once. */
function setup({ free = 1e12, version = '0.40.22', installed = [] as string[] } = {}) {
  const { home, cleanup: remove } = temporaryHome();
  const paths: string[] = [];
  const fetcher: Fetch = async (input) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    paths.push(pathname);
    if (pathname === '/api/version') return version ? Response.json({ version }) : new Response('', { status: 404 });
    if (pathname === '/api/tags') return Response.json({ models: installed.map((name) => ({ name, size: 1e9 })) });
    if (pathname === '/api/show') return Response.json({ capabilities: ['completion'] });
    if (pathname === '/api/pull') return new Response('{"status":"success"}\n');
    if (pathname === '/api/v1/models') return Response.json({ models: [] });
    if (pathname === '/api/v1/models/download') return Response.json({ status: 'completed' });
    return new Response('', { status: 404 });
  };
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: fetcher });
  const jobs = new LocalJobs(() => {});
  cleanup.push(remove, app.close, () => jobs.close());
  const routes = localSetupRoutes(app.store, new BuiltinEmbeddings(home), new RuntimeSetup(home), jobs, fetcher, undefined, undefined, undefined, async () => free);
  const ask = async (id: string, body: object) => await dispatch(routes, new Request(`http://lumen.test/api/local-ai/runtime/${id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  const pull = async (id: 'ollama' | 'lmstudio', model: string) => {
    await ask(id, { action: 'pull', consent: true, model, purpose: 'ask', use: false });
    while (jobs.status(id)?.state === 'working') await Bun.sleep(2);
    const job = jobs.status(id);
    return job?.state === 'failed' ? job.error : job?.state;
  };
  return { app, home, ask, pull, paths };
}

describe('before a download', () => {
  test('a model larger than the free disk is refused, and nothing is asked of the app', async () => {
    const small = setup({ free: 150e9 });
    expect(await small.pull('lmstudio', 'deepseek/deepseek-v4-flash')).toBe('local_disk');
    expect(small.paths).not.toContain('/api/v1/models/download');
    // The person is told the way that is left when Lumen looked at the wrong disk.
    for (const texts of [en, vi]) for (const key of ['error.local_disk', 'models.needsDiskTip'] as const) expect(texts[key]).toMatch(/Ollama (?:or|hoặc) LM Studio/);
    expect(await small.pull('lmstudio', 'poolside/laguna-s-2.1')).toBe('done');
    expect(await setup({ free: 170e9 }).pull('lmstudio', 'deepseek/deepseek-v4-flash')).toBe('done');
  });

  test('one that is already there needs no space, and a size Lumen does not know stops nothing', async () => {
    expect(await setup({ free: 1e9 }).pull('ollama', 'qwen3.5:4b')).toBe('local_disk');
    expect(await setup({ free: 1e9, installed: ['qwen3.5:4b'] }).pull('ollama', 'qwen3.5:4b')).toBe('done');
    expect(await setup({ free: 1e9 }).pull('ollama', 'invented-notes:7b')).toBe('done');
  });

  test('some space stays free, and a disk that cannot be read stops nothing', () => {
    expect(diskNeeded(156e9)).toBe(161e9);
    expect(diskNeeded(0.3e9)).toBe(0.6e9);
    expect([hasDiskFor(10e9, 14.9e9), hasDiskFor(10e9, 15e9), hasDiskFor(10e9, undefined)]).toEqual([false, true, true]);
  });

  test('the disk is the one the app keeps its models on', async () => {
    const { home, cleanup: remove } = temporaryHome();
    cleanup.push(remove);
    // The folders do not exist yet, then one is set that does.
    const usual = await modelsFree('lmstudio', home);
    expect(usual).toBeGreaterThan(0);
    mkdirSync(join(home, '.lmstudio'), { recursive: true });
    for (const text of ['not json', '{"downloadsFolder":7}', JSON.stringify({ downloadsFolder: home })]) {
      writeFileSync(join(home, '.lmstudio', 'settings.json'), text);
      expect(await modelsFree('lmstudio', home)).toBeGreaterThan(0);
    }
  });
});

describe('a model that needs a newer Ollama', () => {
  const muse = 'muse-glimmer-1.5:30b';

  test('is refused by an older one, or one that does not say, and works in a newer one', async () => {
    for (const version of ['0.40.22', '']) {
      const old = setup({ version });
      expect(await old.pull('ollama', muse)).toBe('local_ollama_old');
      expect(old.paths).not.toContain('/api/pull');
    }
    expect(await setup({ version: '0.40.22' }).pull('ollama', 'muse-glimmer-1.5')).toBe('local_ollama_old');
    expect(await setup({ version: '0.40.25' }).pull('ollama', muse)).toBe('done');
    expect(await setup({ version: '0.40.22' }).pull('lmstudio', 'meta/muse-glimmer-1.5')).toBe('done');
  });

  test('is a pick only once that version runs, or in LM Studio', () => {
    const mac = { platform: 'darwin', arch: 'arm64', memoryBytes: 128 * 1024 ** 3, usableBytes: 96 * 1024 ** 3 };
    expect(recommend('write', 'ollama', mac).slow).toBeUndefined();
    expect(recommend('write', 'ollama', mac, [], '0.40.22').slow).toBeUndefined();
    expect(recommend('write', 'ollama', mac, [], '0.41.0').slow).toMatchObject({ id: muse });
    expect(recommend('write', 'ollama', mac, [muse]).slow).toMatchObject({ id: muse });
    expect(recommend('write', 'lmstudio', mac).slow).toMatchObject({ id: 'meta/muse-glimmer-1.5' });
  });

  test('versions are compared by number, and the message names the version in the list', () => {
    expect([atLeast('0.40.25', '0.40.25'), atLeast('0.100.0', '0.40.25'), atLeast('1.0', '0.40.25'), atLeast('0.40.25-rc1', '0.40.25')]).toEqual([true, true, true, true]);
    expect([atLeast('0.40.9', '0.40.25'), atLeast('0.4', '0.40.25'), atLeast(undefined, '0.40.25')]).toEqual([false, false, false]);
    expect(ollamaMissing('lmstudio', muse, undefined)).toBeUndefined();
    expect(ollamaFrom('muse-glimmer:30b')).toBeUndefined();
    const wanted = [...new Set(RECOMMENDED_MODELS.flatMap((item) => item.ollamaFrom ?? []))];
    expect(wanted).toHaveLength(1);
    for (const texts of [en, vi]) expect(texts['error.local_ollama_old']).toContain(wanted[0]!);
  });
});

describe('the model Lumen leaves out', () => {
  test('is not used, loaded or saved', async () => {
    const { app, ask, paths } = setup({ installed: ['loyal-puli:30b'] });
    for (const action of ['use', 'load']) await expect(ask('ollama', { action, model: 'loyal-puli:30b', purposes: ['ask'] })).rejects.toMatchObject({ code: 'local_model_left_out' });
    const save = dispatch(app.routes, new Request('http://lumen.test/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ values: { 'default.ask.provider': 'ollama', 'default.ask.model': 'loyal-puli:30b' } }) }));
    await expect(Promise.resolve(save)).rejects.toMatchObject({ code: 'local_model_left_out' });
    const question = dispatch(app.routes, new Request('http://lumen.test/api/models/test', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ provider: 'ollama', model: 'loyal-puli:30b' }) }));
    await expect(Promise.resolve(question)).rejects.toMatchObject({ code: 'local_model_left_out' });
    expect(paths).not.toContain('/api/generate');
  });

  test('is no longer the model for questions when it was saved earlier, and every other choice stays', () => {
    const { home, cleanup: remove } = temporaryHome();
    cleanup.push(remove);
    const open = () => openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
    const before = open();
    for (const job of ['ask', 'generate', 'suggest', 'connect']) save(before.store, job, 'ollama', 'loyal-puli:30b');
    before.close();
    const after = open();
    cleanup.push(after.close);
    const kept = Object.fromEntries(['generate', 'suggest', 'connect'].flatMap((job) => [[`default.${job}.provider`, 'ollama'], [`default.${job}.model`, 'loyal-puli:30b']]));
    expect(settingValues(after.store)).toMatchObject({ 'default.ask.provider': null, 'default.ask.model': null, ...kept });
  });

  test('kept for suggestions and connections, that work never moves to the cloud model for questions', async () => {
    const { home, cleanup: remove } = temporaryHome();
    const outside: string[] = [], local: string[] = [], asked: { provider: string; system: string }[] = [];
    const watch = (seen: string[]): Fetch => async (input) => { seen.push(new URL(input instanceof Request ? input.url : input).pathname); return new Response('', { status: 404 }); };
    const open = () => openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: watch(local), fetch: watch(outside) });
    const before = open();
    save(before.store, 'ask', 'google', 'gemini-test');
    for (const job of ['suggest', 'connect']) save(before.store, job, 'ollama', 'loyal-puli:30b');
    before.mind.configure({ ai: true, aiDaily: 100 });
    before.close();

    const app = open();
    cleanup.push(remove, app.close);
    // The cloud model answers here. Any other request goes its usual way.
    const service = app.generation as unknown as { workspaceText: (request: { provider: string; system: string }, signal?: AbortSignal) => Promise<unknown> };
    const usual = service.workspaceText.bind(app.generation);
    service.workspaceText = async (request, signal) => {
      asked.push(request);
      return request.provider === 'google' ? { text: '{"summary":"Notes.","questions":[],"steps":[],"suggestions":[]}', model: 'gemini-test' } : usual(request, signal);
    };
    const [note] = app.store.createRecords('default-notes', [{ title: 'Harbour bridge', body: 'Opens in spring.' }, { title: 'Steel order', body: 'Beams for the harbour bridge.' }]);
    let refused = 0;
    for (let n = 0; n < 4; n += 1) {
      await app.mind.run(true);
      const { usedToday, lastError } = app.mind.status().ai;
      // A refusal is no request of the day, and the background goes on at its next pass, not an hour later.
      expect(usedToday).toBe(asked.filter(({ provider }) => provider === 'google').length);
      if (lastError !== 'local_model_left_out') continue;
      refused += 1;
      expect((app.mind as unknown as { aiAfter: number }).aiAfter - Date.now()).toBeLessThanOrEqual(60_000);
    }
    expect(refused).toBeGreaterThan(0);
    const send = (method: string, path: string, body?: object) => dispatch(app.routes, new Request(`http://lumen.test${path}`, { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) })) as Promise<any>;
    const guidance = `/api/records/${note!.id}/guidance`;
    await expect(send('POST', `${guidance}/generate`, { provider: 'google', model: 'gemini-test', locale: 'en' })).rejects.toMatchObject({ code: 'suggest_model_changed' });
    await send('POST', `${guidance}/generate`, { provider: 'ollama', model: 'loyal-puli:30b', locale: 'en' });
    let ai: any;
    do { await Bun.sleep(5); ({ ai } = await send('GET', guidance)); } while (ai.working);
    expect(ai).toMatchObject({ error: 'local_model_left_out', result: null });
    expect(app.mind.status().ai).toMatchObject({ usedToday: asked.filter(({ provider }) => provider === 'google').length, elsewhere: false });
    // Both jobs were tried, with their own model only. The cloud one wrote nothing but the picture it was allowed to.
    expect(asked.filter(({ provider }) => provider === 'ollama').length).toBeGreaterThanOrEqual(2);
    expect(asked.filter(({ provider, system }) => provider !== 'ollama' && !system.includes('picture of one person'))).toEqual([]);
    expect(outside).toEqual([]);
    expect(local.filter((path) => /chat|generate|completions/.test(path))).toEqual([]);
  }, 20_000);

  test('is known by other spellings, no other model is meant, and it is no choice, so one press also uses the first model', () => {
    const names = ['L\u00f3yal Puli', 'loyal-30b-puli', 'someone/LOYAL_PULI-gguf', 'someone/loyal-oak-puli:7b'];
    expect(names.map((name) => isLeftOut(name))).toEqual([true, true, true, true]);
    const press = (model: string) => firstModel({ 'default.generate.provider': 'ollama', 'default.generate.model': model });
    expect([...names, 'someone/oak:7b'].map(press)).toEqual([true, true, true, true, false]);
    expect(['loyal:7b', 'puli-7b', 'royal-puli'].map((name) => isLeftOut(name))).toEqual([false, false, false]);
  });
});

test('Muse Glimmer 30B is too big for a Mac below the minimum LM Studio gives', () => {
  const G = 1024 ** 3, sizeBytes = 18_157_012_832, leastBytes = leastFor('meta/muse-glimmer');
  expect(leastBytes).toBe(25_800_000_000);
  expect(leastFor('meta/muse-glimmer-1.5')).toBeUndefined();
  const fit = (gb: number) => memoryFit({ sizeBytes, leastBytes }, { memoryBytes: gb * G, usableBytes: gb * 0.74 * G, freeBytes: gb * 0.3 * G });
  expect(fit(32)).toMatchObject({ fit: 'tooBig', bytes: 25_800_000_000 });
  expect(fit(48).fit).toBe('close');
});
