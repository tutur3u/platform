import { afterEach, expect, setSystemTime, test } from 'bun:test';
import { openApp } from '../src/app';
import { databasePath } from '../src/paths';
import { Eraser } from '../src/data/erase';
import { RawStore } from '../src/data/raw-store';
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

/** A pretend Ollama. `sent` has the records of every request, finished or not, and `shown` where it was asked about the model. */
function server(reply: Reply = vectors, show = () => Response.json({ capabilities: ['embedding'] })) {
  const sent: string[][] = [];
  const shown: string[] = [];
  const pretend = { sent, shown, reply, show };
  const fetch: Fetch = async (url, init) => {
    if (String(url).endsWith('/api/show')) { shown.push(String(url)); return pretend.show(); }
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

/** A name in Ollama can stand for a model on its servers. Only Ollama itself knows. */
const away = () => Response.json({ remote_host: 'https://ollama.com:443', remote_model: 'large-embed' });

test('a model that Ollama passes on to another computer gets no record, by itself or when a person asks for it', async () => {
  const model = server(vectors, away);
  const { service, add } = fresh(model);
  add(3);
  await expect(service.index(null)).rejects.toMatchObject({ code: 'embeddings_passed_on' });
  service.start();
  const status = await until(service, ({ retryAt }) => retryAt !== undefined);
  expect(status).toMatchObject({ state: 'unavailable', reason: 'embeddings_passed_on', ready: 0, total: 3 });
  expect(model.shown.length).toBeGreaterThan(1);
  expect(model.sent).toEqual([]);
  // The name stands for a model on this computer again.
  model.show = () => Response.json({ capabilities: ['embedding'] });
  await until(service, complete(3));
});

test('a name that Ollama keeps for its own servers gets nothing, also when an index was made with it before', async () => {
  for (const name of ['large-embed:cloud', 'large-embed-cloud']) {
    const model = server();
    const { service, store, add } = fresh(model);
    const [first] = add(3);
    await service.index(null);
    store.db.query('UPDATE embeddings SET model = ?').run(name);
    setSettings(store, { 'embeddings.model': name });
    store.updateRecord(first!.id, { title: 'Edited since' });
    const [sent, shown] = [model.sent.length, model.shown.length];
    await expect(service.index(null)).rejects.toMatchObject({ code: 'embeddings_passed_on' });
    service.start();
    const searches: QuestionSearch[] = [];
    await service.rankQuestion('Where is it?', NOTE, 5, undefined, undefined, undefined, (search) => searches.push(search));
    expect(searches).toEqual([{ used: 'words', ready: 2, total: 3, reason: 'embeddings_passed_on' }]);
    await Bun.sleep(100);
    expect(service.status()).toMatchObject({ state: 'unavailable', reason: 'embeddings_passed_on', ready: 2, total: 3 });
    // Ollama would pass on the question about the model too.
    expect([model.sent.length, model.shown.length]).toEqual([sent, shown]);
  }
});

test('what changes while Ollama is asked where the model runs still counts', async () => {
  for (const change of ['deleted for good', 'off', 'another address'] as const) for (const asks of ['a person', 'the background', 'a question'] as const) {
    if (change === 'deleted for good' && asks === 'a question') continue;
    const model = server();
    const { home, service, store, add } = fresh(model);
    const [first] = add(2);
    if (asks === 'a question') await service.index(null);
    model.sent.length = 0;
    let done = false;
    model.show = () => {
      if (!done) {
        done = true;
        if (change === 'off') setSettings(store, { 'embeddings.provider': 'off' });
        else if (change === 'another address') store.setSetting('local.ollama.baseURL', 'http://127.0.0.1:32512/v1');
        else {
          const eraser = new Eraser(home, store, new RawStore(home, store));
          eraser.erase(first!.id, { token: eraser.plan(first!.id).token, chats: [], backup: false });
        }
      }
      return Response.json({ capabilities: ['embedding'] });
    };
    if (asks === 'the background') {
      service.start();
      if (change === 'off') await until(service, ({ state }) => state === 'off' && done);
      else await until(service, complete(change === 'another address' ? 2 : 1));
    } else if (asks === 'a person') await service.index(null).catch(() => {});
    else {
      const searches: QuestionSearch[] = [];
      await service.rankQuestion('Where is it?', NOTE, 5, undefined, undefined, undefined, (search) => searches.push(search));
      expect(searches).toMatchObject([{ used: 'words', reason: change === 'off' ? 'embeddings_off' : 'embeddings_not_ready' }]);
    }
    expect(done).toBe(true);
    const sent = JSON.stringify(model.sent);
    if (change === 'deleted for good') expect([change, asks, sent.includes('Record 0')]).toEqual([change, asks, false]);
    // The background goes on by itself at the new address.
    else if (!(change === 'another address' && asks === 'the background')) expect([change, asks, sent]).toEqual([change, asks, '[]']);
  }
});

test('Settings says why questions use words only until the model has answered again', async () => {
  const model = server();
  const { service, add } = fresh(model);
  add(3);
  await service.index(null);
  model.show = away;
  const ask = () => service.rankQuestion('Where is it?', NOTE, 5);
  cleanup.push(() => setSystemTime());
  await ask();
  setSystemTime(Date.now() + 60_000);
  expect(service.status()).toMatchObject({ state: 'unavailable', reason: 'embeddings_passed_on', ready: 3, total: 3 });
  model.show = () => Response.json({ capabilities: ['embedding'] });
  expect(await ask()).toHaveLength(3);
  expect(service.status()).toMatchObject({ state: 'ready', ready: 3, total: 3 });
});

test('it gets no question either when its name went to such a model after the index was made', async () => {
  const model = server();
  const { service, add } = fresh(model);
  add(3);
  await service.index(null);
  const before = model.sent.length;
  model.show = away;
  const searches: QuestionSearch[] = [];
  expect(await service.rankQuestion('Where is it?', NOTE, 5, undefined, undefined, undefined, (search) => searches.push(search))).toEqual([]);
  expect(searches).toMatchObject([{ used: 'words', reason: 'embeddings_passed_on' }]);
  expect(model.sent).toHaveLength(before);
});

test('Ollama is asked at the address that gets the records, and without an answer nothing is sent', async () => {
  const model = server(vectors, () => new Response('', { status: 503 }));
  const { service, add, store } = fresh(model);
  store.setSetting('local.ollama.baseURL', 'http://127.0.0.1:32512/prefix/v1');
  add(1);
  await expect(service.index(null)).rejects.toMatchObject({ code: 'embeddings_unavailable' });
  expect(model.shown).toEqual(['http://127.0.0.1:32512/prefix/api/show']);
  expect(model.sent).toEqual([]);
});

test('only a clear answer about the model lets records go', async () => {
  const odd = [...[302, 400, 401, 403, 405, 429].map((status) => () => new Response('{}', { status })), () => new Response('Hello'), () => new Response(''), () => Response.json([])];
  for (const show of odd) {
    const model = server(vectors, show);
    const { service, add } = fresh(model);
    add(1);
    await expect(service.index(null)).rejects.toMatchObject({ code: 'embeddings_unavailable' });
    expect(model.sent).toEqual([]);
  }
  // It does not know the model or the question, and says so to the records as well.
  const model = server(vectors, () => new Response('', { status: 404 }));
  const { service, add } = fresh(model);
  add(1);
  expect(await service.index(null)).toMatchObject({ indexed: 1 });
});
