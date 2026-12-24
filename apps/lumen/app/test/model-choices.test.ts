import { afterEach, beforeEach, expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import type { Guidance } from '../src/guidance/types';
import { parseOllamaTags } from '../src/llm/local';
import { alternative } from '../src/models/alternative';
import { watchModel } from '../src/models/saved';
import type { ModelList, ReadyModel } from '../src/models/types';
import type { Fetch } from '../src/net/pinned-fetch';
import type { FinderModel } from '../src/review/types';
import { dispatch } from '../src/server/router';
import { settingValues } from '../src/settings';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

/** LM Studio with two models that write and one that does not. Ollama is off. */
const servers: Fetch = async (input) => {
  const url = new URL(input instanceof Request ? input.url : input);
  await listing();
  if (url.port !== '1234') throw new Error('offline');
  return url.pathname === '/api/v1/models' ? Response.json({ models: [
    { key: 'lab/small', display_name: 'Lab Small', type: 'llm', size_bytes: 2e9, loaded_instances: [{ id: 'lab/small' }] },
    { key: 'lab/large', type: 'llm', size_bytes: 9e9 }, { key: 'lab/vectors', type: 'embedding' },
  ] }) : new Response('not found', { status: 404 });
};
const SMALL: FinderModel = { provider: 'lmstudio', label: 'LM Studio', model: 'lab/small', place: 'device' };
const LARGE = { ...SMALL, model: 'lab/large' };
const FLASH: FinderModel = { provider: 'google', label: 'Google Gemini', model: 'gemini-3.8-flash', place: 'cloud' };

let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let sent: { provider: string; model: string }[];
let before: () => void;
/** What happens while a server is asked for its models. */
let listing: () => unknown = () => {};
beforeEach(async () => {
  data = temporaryHome(); sent = []; before = listing = () => {};
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: servers });
  (app.generation as unknown as { workspaceText: unknown }).workspaceText = async (request: FinderModel) => {
    before(); sent.push({ provider: request.provider, model: request.model });
    return { text: '{"next":[],"know":[],"questions":["What is left?"]}', model: request.model };
  };
  app.store.setSetting('default.ask.provider', 'lmstudio');
  app.store.setSetting('default.ask.model', 'lab/small');
  app.store.setSetting('default.generate.provider', 'lmstudio');
});
afterEach(() => { app.close(); data.cleanup(); });

const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const list = () => call<ModelList>('GET', '/api/models/choices');
const note = () => app.store.createRecords('default-notes', [{ title: 'Harbour library', body: 'Kofi pays for the opening.' }])[0]!.id;
const read = async (id: string) => (await call<Guidance>('GET', `/api/records/${id}/guidance`)).ai!;
const run = async (id: string, body: object) => {
  await call('POST', `/api/records/${id}/guidance/generate`, { locale: 'en', ...body });
  for (let tries = 0; tries < 200; tries += 1) { const ai = await read(id); if (!ai.working) return ai; await Bun.sleep(5); }
  throw new Error('Still working');
};
const pick = ({ provider, model, place }: FinderModel) => ({ provider, model, place, own: true });
const saved = () => Object.fromEntries(Object.entries(settingValues(app.store)).filter(([key]) => key.startsWith('default.')));

test('only models that write and answer now are listed, and each other source says what it needs', async () => {
  const { models, more, usual } = await list();
  expect(models).toEqual([
    { ...SMALL, name: 'Lab Small', loaded: true, sizeBytes: 2e9, first: true, reads: true }, { ...LARGE, sizeBytes: 9e9 },
  ]);
  expect(more.map(({ provider, need }) => [provider, need])).toEqual([['openai', 'key'], ['anthropic', 'key'], ['google', 'key'], ['tuturuuu-ai', 'key'], ['ollama', 'setup']]);
  expect(usual).toMatchObject({ suggest: SMALL, connect: SMALL, ask: SMALL, generate: null });
  await app.secrets.set('google', canaryKey());
  const cloud = async () => (await list()).models.filter((item) => item.provider === 'google');
  // Without a list of cloud models there is the usual one, and the one chosen before.
  expect(await cloud()).toEqual([{ ...FLASH, first: true }]);
  app.store.setSetting('default.generate.provider', 'google');
  app.store.setSetting('default.generate.model', 'glass-heron-0');
  expect((await cloud()).map(({ model }) => model)).toEqual([FLASH.model, 'glass-heron-0']);
  app.close();
  const listed = (model: string, capabilities = ['structured-output']) => ({ id: `google/${model}`, provider: 'google', model, name: `The ${model}`, context: 1_000, capabilities, cacheRead: '0.0000001' });
  writeFileSync(join(data.home, 'model-catalog.json'), JSON.stringify({ updatedAt: Date.now(), models: [listed('glass-heron-1'), listed('glass-heron-2'), listed('glass-heron-2-batch'), listed('glass-heron-image', ['image-generation'])] }));
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: servers });
  await app.secrets.set('google', canaryKey());
  await call('GET', '/api/models/catalog');
  expect((await cloud()).map(({ model, name }) => [model, name])).toEqual([[FLASH.model, undefined], ['glass-heron-0', undefined], ['glass-heron-2', 'The glass-heron-2'], ['glass-heron-1', 'The glass-heron-1']]);
});

test('a model picked for one run reads that record once and changes no saved choice', async () => {
  const id = note();
  const choices = saved();
  const ai = await run(id, pick(LARGE));
  expect(ai).toMatchObject({ model: SMALL, error: null, asked: null, result: { model: 'lab/large', provider: 'lmstudio', place: 'device' } });
  expect(saved()).toEqual(choices);
  expect((await run(id, { provider: 'lmstudio', model: 'lab/small' })).result!.model).toBe('lab/small');
  expect(sent.map(({ model }) => model)).toEqual(['lab/large', 'lab/small']);
});

test('a model that is not ready, cannot write, was not shown or runs elsewhere than shown gets nothing', async () => {
  const id = note();
  for (const model of [FLASH, { ...SMALL, provider: 'ollama' }, { ...SMALL, model: 'lab/vectors' }, { ...SMALL, model: 'lab/unknown' }, { ...SMALL, provider: 'sample', model: 'sample' }, { ...SMALL, provider: 'nobody' }])
    await expect(run(id, pick(model))).rejects.toMatchObject({ code: 'model_not_ready' });
  await expect(run(id, pick({ ...LARGE, place: 'network' }))).rejects.toMatchObject({ code: 'suggest_model_changed' });
  // Without saying it was picked, only the saved model is asked. A picked one says where it runs and is never asked by itself.
  await expect(run(id, { provider: 'lmstudio', model: 'lab/large' })).rejects.toMatchObject({ code: 'suggest_model_changed' });
  await expect(run(id, { ...pick(LARGE), place: undefined })).rejects.toMatchObject({ code: 'invalid_request' });
  await expect(run(id, { ...pick(LARGE), auto: true })).rejects.toMatchObject({ code: 'invalid_request' });
  expect(sent).toEqual([]);
});

test('records stay here when the address of the model changes while it waits for its turn', async () => {
  const id = note();
  await call('POST', `/api/records/${id}/guidance/generate`, { locale: 'en', ...pick(LARGE) });
  app.store.setSetting('local.lmstudio.baseURL', 'http://192.168.7.7:1234/v1');
  let ai = await read(id);
  while (ai.working) { await Bun.sleep(5); ai = await read(id); }
  expect(ai).toMatchObject({ error: 'suggest_model_changed', asked: LARGE });
  expect(sent).toEqual([]);
});

test('a model picked in Generate writes once where it was shown to run, and changes no saved choice', async () => {
  const written: string[] = [];
  (app.generation as unknown as { run: unknown }).run = async ({ provider, model }: FinderModel) => { written.push(`${provider} ${model}`); return { records: [], skipped: 0 }; };
  const choices = saved();
  const generate = (body: object) => call('POST', '/api/collections/default-notes/generate', { instruction: 'Two notes', count: 2, locale: 'en', preview: true, ...body });
  await generate({ provider: 'lmstudio', model: 'lab/large', place: 'device' });
  for (const place of ['cloud', 'network', 'moon', null]) await expect(generate({ provider: 'lmstudio', model: 'lab/large', place })).rejects.toMatchObject({ code: 'suggest_model_changed' });
  app.store.setSetting('local.lmstudio.baseURL', 'http://192.168.7.7:1234/v1');
  await expect(generate({ provider: 'lmstudio', model: 'lab/large', place: 'device' })).rejects.toMatchObject({ code: 'suggest_model_changed' });
  await expect(call('POST', '/api/collections/default-notes/generate/stream', { instruction: 'Two notes', count: 2, provider: 'lmstudio', model: 'lab/large', place: 'device' })).rejects.toMatchObject({ code: 'suggest_model_changed' });
  expect(written).toEqual(['lmstudio lab/large']);
  expect(saved()).toEqual(choices);
});

test('after a failure the record names the model that failed, and the saved one stays', async () => {
  const id = note();
  before = () => { throw new Error('gone'); };
  expect(await run(id, pick(LARGE))).toMatchObject({ model: SMALL, asked: LARGE, error: 'generation_failed', result: null });
});

test('keeping a model for suggestions saves only that one, and suggestions then use it', async () => {
  const id = note();
  const choices = saved();
  await call('PUT', '/api/settings', { values: { 'default.suggest.provider': 'lmstudio', 'default.suggest.model': 'lab/large' } });
  expect(saved()).toEqual({ ...choices, 'default.suggest.provider': 'lmstudio', 'default.suggest.model': 'lab/large' });
  expect((await list()).usual).toMatchObject({ suggest: LARGE, connect: SMALL, ask: SMALL });
  expect((await read(id)).model).toEqual(LARGE);
  expect(app.mind.finder.model()).toMatchObject({ model: 'lab/small' });
  await expect(call('PUT', '/api/settings', { values: { 'default.suggest.model': 'lab/vectors' } })).rejects.toMatchObject({ code: 'local_model_purpose' });
});

test('"Same as questions" takes back one kept model alone, and a run that waits for the earlier one stops', async () => {
  const id = note();
  const save = (values: object) => call('PUT', '/api/settings', { values });
  const choices = saved();
  const connect = { 'default.connect.provider': 'lmstudio', 'default.connect.model': 'lab/large' };
  await save({ 'default.suggest.provider': 'lmstudio', 'default.suggest.model': 'lab/large', ...connect });
  await call('POST', `/api/records/${id}/guidance/generate`, { locale: 'en', provider: 'lmstudio', model: 'lab/large' });
  await save({ 'default.suggest.provider': null, 'default.suggest.model': null });
  let ai = await read(id);
  while (ai.working) { await Bun.sleep(5); ai = await read(id); }
  expect(ai).toMatchObject({ model: SMALL, error: 'suggest_model_changed', asked: LARGE });
  expect(sent).toEqual([]);
  expect(saved()).toEqual({ ...choices, ...connect });
  expect((await list()).usual).toMatchObject({ suggest: SMALL, connect: LARGE, ask: SMALL });
});

test('None for questions takes back the models kept apart and stops a run that waits, and a model can still be picked after it', async () => {
  const id = note();
  const save = (values: object) => call('PUT', '/api/settings', { values });
  await save({ 'default.suggest.provider': 'lmstudio', 'default.suggest.model': 'lab/large', 'default.connect.provider': 'lmstudio', 'default.connect.model': 'lab/large' });
  await call('POST', `/api/records/${id}/guidance/generate`, { locale: 'en', ...pick(LARGE) });
  await save({ 'default.ask.provider': 'off', 'default.ask.model': null });
  let ai = await read(id);
  while (ai.working) { await Bun.sleep(5); ai = await read(id); }
  expect(ai).toMatchObject({ model: null, auto: false, error: 'suggest_no_model' });
  expect(sent).toEqual([]);
  expect(Object.values((await list()).usual).filter(Boolean)).toEqual([]);
  await expect(run(id, { provider: 'lmstudio', model: 'lab/small' })).rejects.toMatchObject({ code: 'suggest_no_model' });
  expect((await run(id, pick(LARGE))).result!.model).toBe('lab/large');
  await save({ 'default.suggest.provider': 'lmstudio', 'default.suggest.model': 'lab/large' });
  expect(await read(id)).toMatchObject({ model: LARGE, auto: false });
});

const NONE = { 'default.ask.provider': 'off', 'default.ask.model': null };
const ASK = { 'default.ask.provider': 'lmstudio', 'default.ask.model': 'lab/small' };

test('a waiting run stops for good when None is chosen, also when a model is chosen again after it, or when its server moves', async () => {
  const save = (values: object) => call('PUT', '/api/settings', { values });
  const watch = (job: 'suggest' | null) => watchModel(app.store, app.generation, SMALL, job);
  for (const job of ['suggest', null] as const) {
    const still = watch(job);
    still();
    await save(NONE);
    await save(ASK);
    expect(still).toThrow(expect.objectContaining({ code: 'suggest_no_model' }));
    expect(watch(job)).not.toThrow();
  }
  // From one address in the network to another it is "On your network" both times, and still not where the person said.
  app.store.setSetting('local.lmstudio.baseURL', 'http://192.168.7.7:1234/v1');
  const still = watchModel(app.store, app.generation, { ...SMALL, place: 'network' }, null);
  still();
  app.store.setSetting('local.lmstudio.baseURL', 'http://192.168.7.8:1234/v1');
  expect(still).toThrow(expect.objectContaining({ code: 'suggest_model_changed' }));
});

test('a model that is still being checked when None is chosen is not kept after it', async () => {
  const wait = Promise.withResolvers<void>();
  let asked = 0;
  listing = () => { asked += 1; return wait.promise; };
  const keep = call('PUT', '/api/settings', { values: { 'default.suggest.provider': 'lmstudio', 'default.suggest.model': 'lab/large' } }).catch((error) => error.code);
  while (!asked) await Bun.sleep(5);
  await call('PUT', '/api/settings', { values: NONE });
  wait.resolve();
  expect(await keep).toBe('suggest_no_model');
  expect(saved()).toMatchObject({ 'default.ask.provider': 'off', 'default.suggest.provider': null, 'default.suggest.model': null });
});

test('by itself a record goes to the model for questions or stays on this computer, never to a cloud kept for suggestions', async () => {
  const id = note();
  await app.secrets.set('google', canaryKey());
  app.mind.configure({ ai: true });
  expect((await read(id)).auto).toBe(true);
  const keep = (model: FinderModel) => call('PUT', '/api/settings', { values: { 'default.suggest.provider': model.provider, 'default.suggest.model': model.model } });
  await keep(FLASH);
  expect(await read(id)).toMatchObject({ model: FLASH, auto: false });
  expect((await run(id, { provider: 'google', model: FLASH.model, place: 'cloud', auto: true })).result).toBeNull();
  expect(sent).toEqual([]);
  await keep(LARGE);
  expect((await read(id)).auto).toBe(true);
});

test('a record read by itself is not sent once questions moved to another model while it waited, and one that was asked for is', async () => {
  await app.secrets.set('google', canaryKey());
  // Nothing runs by itself before the key was used once.
  await app.secrets.get('google');
  const save = (values: object) => call('PUT', '/api/settings', { values });
  const cloud = { 'default.ask.provider': 'google', 'default.ask.model': FLASH.model };
  await save({ ...cloud, 'default.suggest.provider': 'google', 'default.suggest.model': FLASH.model });
  app.mind.configure({ ai: true });
  // What the real request does once its key is there.
  let key: () => unknown = () => {};
  (app.generation as unknown as { workspaceText: unknown }).workspaceText = async ({ provider, model, still }: FinderModel & { still: () => void }) => {
    await key(); still(); sent.push({ provider, model });
    return { text: '{"next":[],"know":[],"questions":["What is left?"]}', model };
  };
  const start = async (auto: boolean, moves: boolean) => {
    await save(cloud);
    // The first cloud here is named on the page before it reads by itself.
    app.mind.tell(app.mind.status().ai.first, true);
    const id = note();
    expect((await read(id)).auto).toBe(true);
    key = () => moves ? save(ASK) : undefined;
    const used = app.mind.status().ai.usedToday;
    const ai = await run(id, { provider: 'google', model: FLASH.model, place: 'cloud', auto });
    return { error: ai.error, used: app.mind.status().ai.usedToday - used, sent: sent.splice(0).length };
  };
  expect(await start(true, true)).toEqual({ error: 'suggest_model_changed', used: 0, sent: 0 });
  expect(await start(true, false)).toEqual({ error: null, used: 1, sent: 1 });
  expect(await start(false, true)).toEqual({ error: null, used: 1, sent: 1 });
});

test('an Ollama model that runs on another computer is not listed, whatever its name is', () => {
  const far = { remote_model: 'big:120b', remote_host: 'https://ollama.com:443' };
  expect(parseOllamaTags({ models: [{ name: 'helper:latest', ...far }, { name: 'here:8b' }, { name: 'also:8b', remote_model: '', remote_host: null }] })!.map(({ id }) => id)).toEqual(['here:8b', 'also:8b']);
});

test('what is offered after a failure keeps records where they are when it can', () => {
  const small: ReadyModel = { ...SMALL, loaded: true, sizeBytes: 2e9 };
  const large: ReadyModel = { ...LARGE, sizeBytes: 9e9 };
  const flash: ReadyModel = { ...FLASH, first: true };
  const pro: ReadyModel = { ...FLASH, model: 'gemini-4-neon' };
  const luna: ReadyModel = { ...FLASH, provider: 'openai', model: 'gpt-6-luna', first: true };
  const to = (models: ReadyModel[], failed: FinderModel, code = 'mind_reply') => alternative(models, failed, code)?.model;
  expect(to([small, large, flash], large)).toBe('lab/small');
  expect(to([large, flash], small)).toBe('lab/large');
  // One on this computer comes before a cloud, also a cloud that gets records already.
  expect(to([small, large, { ...flash, reads: true }], small)).toBe('lab/large');
  // A bigger one does not help when memory is short.
  expect(to([small, large, { ...flash, reads: true }], small, 'local_memory')).toBe('gemini-3.8-flash');
  expect(to([small, large, flash], small, 'local_unreachable')).toBe('gemini-3.8-flash');
  expect(to([flash, pro, luna], flash, 'provider_auth')).toBe('gpt-6-luna');
  expect(to([flash, pro, luna, small], flash, 'model_output_limit')).toBe('lab/small');
  // Another model does not help when Lumen itself is away or busy.
  expect(to([small, large], small, 'offline')).toBeUndefined();
  // From a cloud only a usual or chosen model is offered, and nothing when there is no other.
  expect(to([flash, pro], flash)).toBeUndefined();
});

test.each(['Suggest', 'Find connections'])('None chosen for questions while a picked model is checked stops %s, also when a model is chosen again', async (place) => {
  const id = note();
  const start = () => place === 'Suggest' ? call('POST', `/api/records/${id}/guidance/generate`, { locale: 'en', ...pick(LARGE) }) : call('POST', '/api/graph/suggest', pick(LARGE));
  const choose = () => { app.store.setSetting('default.ask.provider', 'lmstudio'); app.store.setSetting('default.ask.model', 'lab/small'); };
  for (const again of [false, true]) {
    choose();
    const [asked, answer] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    listing = () => { asked.resolve(); return answer.promise; };
    const started = start().then(() => 'started', (error: { code: string }) => error.code);
    await asked.promise;
    await call('PUT', '/api/settings', { values: { 'default.ask.provider': 'off', 'default.ask.model': null } });
    if (again) choose();
    answer.resolve();
    expect(await started).toBe('suggest_no_model');
  }
  await app.mind.finder.finished();
  expect([sent, (await read(id)).working]).toEqual([[], false]);
});
