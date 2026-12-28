import { afterEach, beforeEach, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type AppOptions, openApp } from '../src/app';
import { QuestionPictures } from '../src/chat-files/pictures';
import { openDatabase } from '../src/db/database';
import { canLookUp } from '../src/lookups/chat';
import { ModelCatalog } from '../src/model-catalog/service';
import { type CatalogSnapshot, CATALOG_URL } from '../src/model-catalog/types';
import { ModelChoices } from '../src/models/choices';
import { desktopPicker } from '../src/models/desktop-picker';
import type { ModelList } from '../src/models/types';
import type { Fetch } from '../src/net/pinned-fetch';
import { dispatch } from '../src/server/router';
import { UsageStore } from '../src/usage/service';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

/** The day the packed list was made. A new list needs a new date and a new checksum here. */
const PACKED_AT = Date.parse('2026-12-26T10:43:30Z');
const PACKED_SHA256 = '29743aeb1c2efa23e08e5e654ed03a956ff83724b97b5dc832880a018d1844d0';

/** An invented model in the form the address answers with. */
const row = (model: string) => ({ id: `openai/${model}`, name: `The ${model}`, type: 'language', context_window: 64_000,
  tags: ['structured-output', 'tool-use', 'vision'], pricing: { input: '0.000002', output: '0.000006', input_cache_read: '0.0000002' } });
const answer = (...models: string[]) => Response.json({ data: models.map(row) });
/** The same model as it is kept in the data folder. */
const kept = (model: string) => ({ id: `openai/${model}`, provider: 'openai' as const, model, name: `The ${model}`, context: 64_000,
  capabilities: ['structured-output', 'tool-use', 'vision'], input: '0.000002', output: '0.000006', cacheRead: '0.0000002' });

let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp> | undefined;
/** Every address outside this computer that was asked. */
let asked: string[];
/** The headers of those requests. */
let headers: unknown[];
let reply: () => Response;
beforeEach(() => { data = temporaryHome(); asked = []; headers = []; reply = () => { throw new Error('offline'); }; });
afterEach(() => { app?.close(); app = undefined; data.cleanup(); });

const outside: Fetch = async (input, init) => { asked.push(input instanceof Request ? input.url : String(input)); headers.push(init?.headers); return reply(); };
/** As the desktop service opens it: nothing works by itself. */
async function open(options: AppOptions = { desktopPicker }) {
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:', pauseBackground: true, fetch: outside, listFetch: outside,
    localFetch: async () => { throw new Error('offline'); }, ...options });
  await app.secrets.set('openai', canaryKey());
}
const call = <T>(method: string, path: string) => dispatch(app!.routes, new Request(`http://localhost${path}`, { method })) as Promise<T>;
const list = () => call<ModelList>('GET', '/api/models/choices');
const openai = ({ models }: ModelList) => models.filter(({ provider }) => provider === 'openai').map(({ model }) => model);
const file = () => join(data.home, 'model-catalog.json');
const save = (value: unknown) => writeFileSync(file(), typeof value === 'string' ? value : JSON.stringify(value));

test('the packed list is the approved one: names only, without a price or anything else a model can do', () => {
  const bytes = readFileSync(join(import.meta.dir, '../src/models/desktop-list.json'));
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(PACKED_SHA256);
  expect(desktopPicker.updatedAt).toBe(PACKED_AT);
  expect(desktopPicker.models).toHaveLength(69);
  // Open models that OpenAI itself does not serve, and one that ends on 28 January 2027.
  expect(desktopPicker.models.filter(({ id }) => /gpt-oss|gemini-3\.7-flash/.test(id))).toEqual([]);
  for (const { capabilities, input, output, inputTiers, outputTiers, cacheRead, cacheWrite, cacheReadTiers, cacheWriteTiers } of desktopPicker.models) {
    expect(capabilities).toEqual(['structured-output']);
    expect([input, output, inputTiers, outputTiers, cacheRead, cacheWrite, cacheReadTiers, cacheWriteTiers].every((value) => value === undefined)).toBe(true);
  }
});

test('with a key and no saved list the packed models are offered, nobody is asked and nothing is written', async () => {
  await open();
  const first = await list();
  expect(first).toMatchObject({ catalogSource: 'packed', catalogUpdatedAt: PACKED_AT });
  expect(openai(first)).toEqual(expect.arrayContaining(['gpt-6.3-astra', 'gpt-6-sol', 'gpt-5.4-mini']));
  // Only services with a key are offered.
  expect(first.models.every(({ provider }) => provider === 'openai')).toBe(true);
  // What prices, limits, the web and pictures read is still empty.
  expect(await call<CatalogSnapshot>('GET', '/api/models/catalog')).toEqual({ updatedAt: 0, models: [] });
  expect(asked).toEqual([]);
  expect(existsSync(file())).toBe(false);
});

/** What a person sees of each model of a service: its name, or its id without one. */
const seen = ({ models }: ModelList, provider: string) => models.filter((item) => item.provider === provider).map(({ name, model }) => (name ?? model).normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase());

test('two models never look the same in the choice, from the packed list or a loaded one', async () => {
  await open();
  for (const name of ['anthropic', 'google']) await app!.secrets.set(name, canaryKey());
  const packed = await list();
  for (const provider of ['openai', 'anthropic', 'google']) {
    const all = seen(packed, provider);
    expect(all.length).toBeGreaterThan(10);
    expect(new Set(all).size).toBe(all.length);
  }
  // The source calls both of them GPT 5.2, one with a space at the end.
  for (const model of ['gpt-5.2', 'gpt-5.2-pro']) {
    const found = packed.models.find((item) => item.model === model);
    expect(found).toBeDefined();
    expect(found).not.toHaveProperty('name');
  }
  expect(packed.models.find((item) => item.model === 'gpt-6.3-astra')!.name).toBeString();
  reply = () => Response.json({ data: [{ ...row('paper-boat-2'), name: 'Paper Boat' }, { ...row('paper-boat-3'), name: 'paper  boat ' }, row('paper-boat-4')] });
  await call('POST', '/api/models/catalog');
  const loaded = await list();
  expect(loaded.models.filter(({ model }) => model.startsWith('paper')).map(({ model, name }) => [model, name])).toEqual([['paper-boat-4', 'The paper-boat-4'], ['paper-boat-3', undefined], ['paper-boat-2', undefined]]);
});

test('a list saved in the data folder comes first, also an older one and in the first answer', async () => {
  save({ updatedAt: 1_700_000_000_000, models: [kept('paper-boat-2')] });
  await open();
  const saved = await list();
  expect(saved).toMatchObject({ catalogSource: 'loaded', catalogUpdatedAt: 1_700_000_000_000 });
  expect(openai(saved)).toContain('paper-boat-2');
  expect(openai(saved)).not.toContain('gpt-6.3-astra');
  expect(asked).toEqual([]);
});

test.each([['cut off', '{"updatedAt":17000'], ['empty', { updatedAt: 1_700_000_000_000, models: [] }]])('a saved list that is %s leaves the packed one', async (_, value) => {
  save(value);
  await open();
  const shown = await list();
  expect(shown).toMatchObject({ catalogSource: 'packed', catalogUpdatedAt: PACKED_AT });
  expect(openai(shown)).toContain('gpt-6.3-astra');
});

test('loading more that fails keeps the models offered before it, packed or loaded, and sends no key', async () => {
  await open();
  const packed = await list();
  await expect(call('POST', '/api/models/catalog')).rejects.toMatchObject({ code: 'catalog_refresh_failed' });
  expect(await list()).toEqual(packed);
  expect(existsSync(file())).toBe(false);
  reply = () => answer('paper-boat-2', 'paper-boat-3');
  const before = Date.now();
  await call('POST', '/api/models/catalog');
  const loaded = await list();
  expect(loaded.catalogSource).toBe('loaded');
  expect(loaded.catalogUpdatedAt).toBeGreaterThanOrEqual(before);
  expect(openai(loaded)).toEqual(expect.arrayContaining(['paper-boat-2', 'paper-boat-3']));
  expect(openai(loaded)).not.toContain('gpt-6.3-astra');
  for (const bad of [() => new Response('no', { status: 503 }), () => answer(), () => new Response('{"data":')]) {
    reply = bad;
    await expect(call('POST', '/api/models/catalog')).rejects.toMatchObject({ code: 'catalog_refresh_failed' });
    expect(await list()).toEqual(loaded);
  }
  // Each time somebody asked, and never by itself.
  expect(asked).toEqual(Array(5).fill(CATALOG_URL));
  expect(headers).toEqual(Array(5).fill(undefined));
});

test('a packed model has no known cost, looks nothing up and gets no picture, whatever the list says of it', async () => {
  await open();
  const { store, generation } = app!;
  const catalog = new ModelCatalog(data.home, outside, true), db = openDatabase(':memory:'), usage = new UsageStore(db, catalog);
  // An invented packed list that wrongly has prices, tools and pictures.
  const choices = new ModelChoices({ store, generation, catalog }, { updatedAt: PACKED_AT, models: [kept('paper-boat-2')] });
  const known = async () => ({
    cost: usage.record('ask', 'openai', 'paper-boat-2', { inputTokens: 1_000, outputTokens: 500 }).costUsd,
    ordinary: usage.ordinary('openai', 'paper-boat-2', { inputTokens: 1_000, outputTokens: 500 }),
    looksUp: canLookUp(catalog.get().models, 'openai', 'paper-boat-2'),
    sees: Boolean(await new QuestionPictures({ store, raw: {} as never, generation, catalog }).to('openai', 'paper-boat-2')),
  });
  try {
    expect(openai(await choices.list())).toContain('paper-boat-2');
    expect(await choices.check({ provider: 'openai', model: 'paper-boat-2', place: 'cloud' })).toMatchObject({ model: 'paper-boat-2' });
    expect(await known()).toEqual({ cost: null, ordinary: null, looksUp: false, sees: false });
    // The same model from a loaded list has all of it, so the line above can fail.
    reply = () => answer('paper-boat-2');
    await catalog.refresh();
    expect(await known()).toEqual({ cost: expect.closeTo(0.005, 9), ordinary: expect.closeTo(0.005, 9), looksUp: true, sees: true });
  } finally { catalog.close(); db.close(); }
});

test('Lumen by itself has no packed list and answers as before', async () => {
  await open({});
  const shown = await list();
  expect(Object.keys(shown).sort()).toEqual(['models', 'more', 'usual']);
  expect(openai(shown)).toHaveLength(1);
});
