import { afterEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { databasePath } from '../src/paths';
import { openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import { EmbeddingService } from '../src/embeddings/service';
import type { IndexStatus, QuestionSearch } from '../src/embeddings/types';
import type { Fetch } from '../src/net/pinned-fetch';
import { setSettings } from '../src/settings';
import { memoryKeychain, temporaryHome } from './helpers';

const NOTE = 'default-notes';
/** Waits are this much shorter than in Lumen: 5 seconds become 15 ms. */
const PACE = 0.003;
const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

type Reply = (input: string[], signal: AbortSignal) => Response | Promise<Response>;
const vectors = (input: string[]) => Response.json({ embeddings: input.map((text) => [text.length % 7 + 1, text.length % 5 + 1]) });

/** Waits like a busy model, and stops when Lumen hangs up. */
const work = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const stop = () => { clearTimeout(timer); reject(signal.reason); };
  const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, ms);
  if (signal.aborted) stop();
  signal.addEventListener('abort', stop, { once: true });
});

/** A pretend Ollama. `sent` has the records of every request, finished or not. */
function server(reply: Reply = vectors) {
  const sent: string[][] = [];
  const pretend = { sent, reply };
  const fetch: Fetch = async (_url, init) => {
    const { input } = JSON.parse(String(init?.body)) as { input: string[] };
    sent.push(input);
    return pretend.reply(input, init!.signal!);
  };
  return Object.assign(pretend, { fetch });
}

function open(home: string, model: ReturnType<typeof server>, setting: Record<string, string> = { 'embeddings.provider': 'ollama', 'embeddings.model': 'tiny-embed' }) {
  const db = openDatabase(databasePath(home));
  const store = new Store(db);
  setSettings(store, setting);
  const service = new EmbeddingService(store, model.fetch, undefined, undefined, undefined, PACE);
  let closed = false;
  const close = () => { if (!closed) { closed = true; service.close(); db.close(); } };
  cleanup.push(close);
  const add = (n: number, title = 'Record') => store.createRecords(NOTE, Array.from({ length: n }, (_, i) => ({ title: `${title} ${i}` })));
  return { store, service, add, close };
}

function fresh(model: ReturnType<typeof server>, setting?: Record<string, string>) {
  const { home, cleanup: remove } = temporaryHome();
  cleanup.push(remove);
  return { home, ...open(home, model, setting) };
}

async function until(service: EmbeddingService, done: (status: IndexStatus) => boolean, ms = 20_000) {
  const end = Date.now() + ms;
  while (!done(service.status())) {
    if (Date.now() > end) throw new Error(`Not reached: ${JSON.stringify(service.status())}`);
    await Bun.sleep(1);
  }
  return service.status();
}
const complete = (total: number) => (status: IndexStatus) => status.state === 'ready' && status.ready === total && status.total === total;

test('400 records imported at once are all indexed without a click, and later ones join', async () => {
  const model = server();
  const { service, add, store } = fresh(model);
  service.start();
  const rows = add(400);
  await until(service, complete(400));
  expect(Math.max(...model.sent.map((input) => input.length))).toBeLessThanOrEqual(16);
  expect(model.sent.flat()).toHaveLength(400);
  add(3, 'Later');
  store.updateRecord(rows[0]!.id, { title: 'Changed' });
  store.deleteRecord(rows[1]!.id);
  await until(service, complete(402));
  expect(model.sent.flat()).toHaveLength(404);
  expect((store.db.query('SELECT count(*) AS n FROM embeddings').get() as { n: number }).n).toBe(402);
});

test('a slow model gets smaller requests until they fit in the time', async () => {
  const model = server(async (input, signal) => { await work(30 * input.length, signal); return vectors(input); });
  const { service, add } = fresh(model);
  add(24);
  service.start();
  await until(service, complete(24));
  expect(model.sent[0]).toHaveLength(8);
  expect(model.sent[1]!.length).toBeLessThan(8);
});

test('a model that refuses is tried again after growing pauses, and nothing finished is asked again', async () => {
  const model = server();
  const { service, add } = fresh(model);
  add(60);
  const at: number[] = [];
  let answers = 3;
  model.reply = (input) => {
    if (answers-- > 0) return vectors(input);
    at.push(performance.now());
    if (at.length > 5) { model.reply = vectors; return vectors(input); }
    if (at.length % 2) throw new Error('connection refused');
    return new Response('busy', { status: 503 });
  };
  service.start();
  const paused = await until(service, (status) => status.state === 'unavailable');
  expect(paused).toMatchObject({ ready: 24, total: 60, reason: 'embeddings_unavailable', retryAt: expect.any(Number) });
  await until(service, complete(60));
  // The pauses are at least 6, 12, 24, 48 and 96 ms here.
  for (const [index, least] of [6, 12, 24, 48, 90].entries()) expect(at[index + 1]! - at[index]!).toBeGreaterThanOrEqual(least - 2);
  const answered = model.sent.flat().slice(0, 24);
  expect(model.sent.flat().slice(24).some((text) => answered.includes(text))).toBe(false);
});

test('a question stops the records at once, is answered, and the index then becomes complete', async () => {
  const asked = Promise.withResolvers<void>();
  const model = server();
  const { service, add } = fresh(model);
  add(100);
  let stopped = 0;
  model.reply = async (input, signal) => {
    if (input[0] === 'Where is it?') return Response.json({ embeddings: [[1, 1]] });
    if (model.sent.length < 3) return vectors(input);
    asked.resolve();
    await work(60_000, signal).catch((error) => { stopped += 1; throw error; });
    return vectors(input);
  };
  service.start();
  await asked.promise;
  let answering = true;
  service.answering = () => answering;
  const seen: QuestionSearch[] = [];
  const ids = await service.rankQuestion('Where is it?', null, 5, undefined, undefined, undefined, (search) => seen.push(search));
  expect(ids).toHaveLength(5);
  expect(seen).toEqual([{ used: 'meaning', ready: 16, total: 100 }]);
  expect(stopped).toBe(1);
  // The answer is still being written: no records are sent meanwhile.
  const before = model.sent.length;
  await Bun.sleep(60);
  expect(model.sent).toHaveLength(before);
  expect(service.status()).toMatchObject({ state: 'waiting', reason: 'embeddings_waiting', ready: 16 });
  model.reply = vectors;
  answering = false;
  await until(service, complete(100));
});

test('after Lumen is closed half-way it goes on where it stopped', async () => {
  const model = server(async (input, signal) => { await work(2, signal); return vectors(input); });
  const first = fresh(model);
  first.add(200);
  first.service.start();
  await until(first.service, (status) => status.ready >= 60);
  const done = first.service.status().ready;
  first.close();
  await Bun.sleep(20);
  const sent = model.sent.flat().length;
  const second = open(first.home, model);
  expect(second.service.status().ready).toBeGreaterThanOrEqual(done);
  second.service.start();
  await until(second.service, complete(200));
  expect(model.sent.flat().length - sent).toBe(200 - done);
});

test('the running app starts the index by itself, and goes on after a restart', async () => {
  const { home, cleanup: remove } = temporaryHome();
  cleanup.push(remove);
  const model = server();
  const options = { keychain: memoryKeychain(), localFetch: model.fetch, logsPath: ':memory:' };
  const quiet = openApp(home, options);
  setSettings(quiet.store, { 'embeddings.provider': 'ollama', 'embeddings.model': 'tiny-embed' });
  quiet.store.createRecords(NOTE, Array.from({ length: 40 }, (_, i) => ({ title: `Record ${i}` })));
  const count = (app: typeof quiet) => (app.db.query('SELECT count(*) AS n FROM embeddings').get() as { n: number }).n;
  await Bun.sleep(30);
  expect(model.sent).toHaveLength(0);
  quiet.close();
  for (const wanted of [16, 40]) {
    const app = openApp(home, { ...options, autopilot: true });
    // The first run is closed before the rest is done.
    const end = Date.now() + 20_000;
    while (count(app) < wanted && Date.now() < end) await Bun.sleep(0);
    expect(count(app)).toBeGreaterThanOrEqual(wanted);
    app.close();
  }
  expect(model.sent.flat().length).toBeLessThanOrEqual(48);
});

test('a record edited or deleted while the model reads it is indexed as it is afterwards', async () => {
  const wait = Promise.withResolvers<void>();
  const model = server(async (input) => { await wait.promise; return vectors(input); });
  const { service, add, store } = fresh(model);
  const [edited, deleted] = add(3);
  service.start();
  while (!model.sent.length) await Bun.sleep(1);
  store.updateRecord(edited!.id, { title: 'Edited meanwhile' });
  store.deleteRecord(deleted!.id);
  wait.resolve();
  await until(service, complete(2));
  expect(model.sent.at(-1)).toEqual([expect.stringContaining('Edited meanwhile')]);
});

test('one record the model always refuses does not keep the others out', async () => {
  const model = server((input) => input.some((text) => text.includes('Refused')) ? new Response('', { status: 400 }) : vectors(input));
  const { service, add } = fresh(model);
  add(1, 'Refused');
  add(40);
  add(2, 'Refused later');
  service.start();
  const status = await until(service, (now) => now.ready === 40 && now.state === 'unavailable');
  expect(status).toMatchObject({ total: 43, reason: 'embeddings_unavailable' });
});

test('turning it off stops it at once, and another model is indexed from the start', async () => {
  const model = server(async (input, signal) => { await work(3, signal); return vectors(input); });
  const { service, add, store } = fresh(model);
  add(120);
  service.start();
  await until(service, (status) => status.ready >= 16);
  setSettings(store, { 'embeddings.provider': 'off' });
  const sent = model.sent.length;
  await Bun.sleep(60);
  expect(model.sent.length - sent).toBeLessThanOrEqual(1);
  expect(service.status()).toMatchObject({ state: 'off' });
  setSettings(store, { 'embeddings.provider': 'ollama', 'embeddings.model': 'other-embed' });
  expect(service.status()).toMatchObject({ model: 'other-embed', ready: 0 });
  await until(service, complete(120));
});

test('records go to another computer only after a person started that', async () => {
  const model = server();
  const { service, add, store } = fresh(model);
  store.setSetting('local.ollama.baseURL', 'http://192.168.1.20:11434/v1');
  add(40);
  service.start();
  await Bun.sleep(60);
  expect(model.sent).toHaveLength(0);
  expect(service.status()).toMatchObject({ state: 'waiting', reason: 'embeddings_elsewhere', ready: 0 });
  await service.index(null);
  add(5, 'Later');
  await until(service, complete(45));
});

test('a question says which search ran and how much was ready', async () => {
  const model = server();
  const { service, add, store } = fresh(model);
  const seen: QuestionSearch[] = [];
  const ask = async () => { await service.rankQuestion('Anything?', NOTE, 5, undefined, undefined, undefined, (search) => seen.push(search)); return seen.at(-1); };
  add(20);
  expect(await ask()).toEqual({ used: 'words', ready: 0, total: 20, reason: 'embeddings_not_ready' });
  await service.index(NOTE);
  add(2, 'Later');
  expect(await ask()).toEqual({ used: 'meaning', ready: 20, total: 22 });
  model.reply = () => new Response('', { status: 503 });
  expect(await ask()).toEqual({ used: 'words', ready: 20, total: 22, reason: 'embeddings_unavailable' });
  const sent = model.sent.length;
  expect(await ask()).toMatchObject({ used: 'words', reason: 'embeddings_unavailable' });
  expect(model.sent).toHaveLength(sent);
  setSettings(store, { 'embeddings.provider': 'off' });
  expect(await ask()).toMatchObject({ used: 'words', reason: 'embeddings_off' });
  expect(seen).toHaveLength(5);
});
