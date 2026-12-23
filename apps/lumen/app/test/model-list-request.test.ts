import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type AppOptions, openApp } from '../src/app';
import { MediaExtraction } from '../src/data/media';
import { ModelCatalog } from '../src/model-catalog/service';
import { CATALOG_URL } from '../src/model-catalog/types';
import type { Fetch } from '../src/net/pinned-fetch';
import { dispatch } from '../src/server/router';
import { pcm } from './fixtures/voice-live';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

const LIST = { data: [{ id: 'google/paper-boat-2', name: 'Paper Boat 2', type: 'language', context_window: 64_000, pricing: { input: '0.000002', output: '0.000006', input_cache_read: '0.0000002' } }] };
const GOOGLE = { provider: 'google', model: 'paper-boat-2' };
const answer = () => Response.json({ candidates: [{ content: { role: 'model', parts: [{ text: 'Tuesday [1].' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 1_000, candidatesTokenCount: 500, totalTokenCount: 1_500 } });

let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let keychain: ReturnType<typeof memoryKeychain>;
/** Addresses in the order they were asked. */
let asked: string[];
let list: Fetch;
let cloud: () => Response | Promise<Response>;
const saved = () => join(data.home, 'model-catalog.json');
const lists = () => asked.filter((url) => url === CATALOG_URL).length;

async function open(options: AppOptions = {}) {
  app = openApp(data.home, {
    keychain, logsPath: ':memory:', localFetch: async () => { throw new Error('offline'); },
    fetch: async (input) => { asked.push(new URL(String(input)).host); return cloud(); },
    listFetch: (input, init) => { asked.push(String(input)); return list(input, init); }, ...options,
  });
}
const text = (request: { provider: string; model: string } = GOOGLE) => app.generation.workspaceText({ ...request, system: 's', prompt: 'p', operation: 'process' });
const costs = () => (app.db.query('SELECT cost_nanos AS cost FROM ai_usage ORDER BY rowid').all() as { cost: number | null }[]).map(({ cost }) => cost);
async function until(done: () => boolean) {
  for (let tries = 0; !done(); tries += 1) { if (tries > 1_000) throw new Error('It never came'); await Bun.sleep(2); }
}

beforeEach(async () => {
  data = temporaryHome(); keychain = memoryKeychain(); asked = []; cloud = answer; list = async () => Response.json(LIST);
  await open();
  await app.secrets.set('google', canaryKey());
});
afterEach(() => { app.close(); data.cleanup(); });

test('nothing is fetched at the start, and a list that comes before the answer prices the first request', async () => {
  await Bun.sleep(20);
  expect(asked).toEqual([]);
  cloud = async () => { await until(() => existsSync(saved())); return answer(); };
  expect((await text()).usage!.costUsd).toBeCloseTo(0.005, 9);
  await text();
  expect(costs()).toEqual([5_000_000, 5_000_000]);
  expect(lists()).toBe(1);
});

test('a slow list delays no request: that cost stays unknown, and the next one is known', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  list = async () => { await gate; return Response.json(LIST); };
  expect((await text()).usage!.costUsd).toBeNull();
  expect((await text()).usage!.costUsd).toBeNull();
  expect(lists()).toBe(1);
  release();
  await until(() => existsSync(saved()));
  await text();
  expect(costs()).toEqual([null, null, 5_000_000]);
});

test('a list that fails harms no request and is not asked for with every one', async () => {
  list = async () => { throw new Error('offline'); };
  expect((await text()).text).toBe('Tuesday [1].');
  await Bun.sleep(5);
  await text();
  await Bun.sleep(5);
  expect([costs(), lists(), existsSync(saved())]).toEqual([[null, null], 1, false]);
});

test('a local model never causes a fetch, and neither does the offline sample', async () => {
  app.close();
  let local = 0;
  await open({ localFetch: async (input) => {
    if (!String(input).endsWith('/chat/completions')) return new Response('', { status: 404 });
    local += 1;
    return new Response([{ delta: { role: 'assistant', content: 'Tuesday.' }, finish_reason: null }, { delta: {}, finish_reason: 'stop' }]
      .map((choice) => `data: ${JSON.stringify({ id: 'a', model: 'm', choices: [{ index: 0, ...choice }] })}\n\n`).join('') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
  } });
  expect((await text({ provider: 'lmstudio', model: 'm' })).text).toBe('Tuesday.');
  await app.generation.run({ provider: 'sample', collectionId: 'default-notes', instruction: 'Notes', count: 1, locale: 'en' });
  await Bun.sleep(20);
  expect([local, asked]).toEqual([1, []]);
  const catalog = new ModelCatalog(data.home, async (input) => { asked.push(String(input)); return Response.json(LIST); });
  for (const provider of ['ollama', 'lmstudio', 'builtin', 'sample', 'something-new']) catalog.wanted(provider);
  await Bun.sleep(20);
  expect(asked).toEqual([]);
});

test('a request that does not leave fetches nothing, and neither does one with a saved list', async () => {
  await expect(app.generation.workspaceText({ ...GOOGLE, system: 's', prompt: 'p', operation: 'process', still: () => { throw new Error('Another model was chosen'); } })).rejects.toThrow();
  await expect(text({ provider: 'openai', model: 'no-key' })).rejects.toMatchObject({ code: 'key_missing' });
  await Bun.sleep(20);
  expect(asked).toEqual([]);
  // An old list has prices, so a request leaves it as it is.
  writeFileSync(saved(), JSON.stringify({ updatedAt: 1, models: [{ id: 'google/paper-boat-2', ...GOOGLE, name: 'Paper Boat 2', context: 1, capabilities: [], input: '0.000001', output: '0.000001', cacheRead: '0.0000001' }] }));
  app.close();
  await open();
  await text();
  await Bun.sleep(20);
  expect([asked.length, lists()]).toEqual([1, 0]);
});

test('every way to a cloud model asks for the list: a question, new records, a preview, a file and a voice', async () => {
  list = async () => { throw new Error('offline'); };
  app.store.createRecords('default-notes', [{ title: 'Harbour library', body: 'It opens on Tuesday.' }]);
  const make = { ...GOOGLE, collectionId: 'default-notes', instruction: 'Notes', count: 1, locale: 'en' };
  const file = join(data.home, 'sound.wav');
  writeFileSync(file, 'sound');
  const clip = { consent: true, audio: pcm(64), mime: 'audio/wav', style: 'smart', language: 'auto' };
  const ways: Record<string, () => Promise<unknown>> = {
    question: () => app.generation.ask({ ...GOOGLE, question: 'When does it open?' }),
    records: () => app.generation.run(make),
    preview: async () => (await app.generation.stream(make)).text(),
    voice: async () => dispatch(app.routes, new Request('http://localhost/api/voice/transcribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(clip) })),
  };
  for (const [name, way] of Object.entries(ways)) {
    app.close();
    asked = [];
    await open();
    // What the stand-in answers does not fit every way. The request left all the same.
    await way().catch(() => {});
    await until(() => lists() === 1);
    expect([name, asked.filter((url) => url !== CATALOG_URL).length > 0]).toEqual([name, true]);
  }
  const left: string[] = [];
  const media = new MediaExtraction(app.secrets, { record: () => {} } as never, async () => answer(), (provider) => left.push(provider));
  await media.process(file, 'audio/wav', 'Sound', { locale: 'en', provider: 'google', consent: true });
  expect(left).toEqual(['google']);
});

test('closing ends a fetch that is under way, and no list is written afterwards', async () => {
  let stopped = false;
  list = (_, init) => new Promise((_, reject) => init!.signal!.addEventListener('abort', () => { stopped = true; reject(new Error('stopped')); }));
  await text();
  await until(() => lists() === 1);
  app.close();
  expect(stopped).toBe(true);
  // Also when the answer is there at that moment.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const catalog = new ModelCatalog(data.home, async () => { await gate; return Response.json(LIST); });
  const waiting = catalog.list();
  catalog.close();
  release();
  expect((await waiting).models).toEqual([]);
  expect(existsSync(saved())).toBe(false);
  await open();
});
