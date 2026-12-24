import { afterEach, describe, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { CloudAccess } from '../src/embeddings/cloud';
import { EmbeddingService } from '../src/embeddings/service';
import type { CloudOffer, IndexStatus, QuestionSearch } from '../src/embeddings/types';
import { openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import { LumenError } from '../src/errors';
import type { Fetch } from '../src/net/pinned-fetch';
import { databasePath } from '../src/paths';
import { dispatch } from '../src/server/router';
import { setSettings } from '../src/settings';
import type { UsageStore } from '../src/usage/service';
import { fakeGoogle, HOST, vectorsFor } from './fake-google';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

const NOTE = 'default-notes';
const GEMINI = { provider: 'google', model: 'gemini-embedding-2' };
const AGREE = { ...GEMINI, consent: true };
const STOP = '/api/embeddings/next?provider=google&model=gemini-embedding-2';
const LOCAL = { 'embeddings.provider': 'ollama', 'embeddings.model': 'tiny-embed' };
const PACE = 0.003;
const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

/** A pretend Ollama with vectors of another size, so a mix would show. */
function ollama() {
  const model = { on: true, texts: [] as string[], requests: 0, during: undefined as (() => unknown) | undefined };
  const fetch: Fetch = async (url, init) => {
    if (!model.on) throw new Error('connection refused');
    if (String(url).endsWith('/api/show')) return Response.json({ capabilities: ['embedding'] });
    const { input } = JSON.parse(String(init?.body)) as { input: string[] };
    model.texts.push(...input);
    model.requests += 1;
    await model.during?.();
    return Response.json({ embeddings: input.map((text) => [text.length % 7 + 1, 1]) });
  };
  return Object.assign(model, { fetch });
}

/** The whole app, without its background work: the index grows only when it is asked to. */
async function app(google = fakeGoogle(), key: string | null = canaryKey(['AI', 'za'])) {
  const temporary = temporaryHome();
  const local = ollama();
  const opened = openApp(temporary.home, { keychain: memoryKeychain(), localFetch: local.fetch, fetch: google.fetch, logsPath: ':memory:' });
  cleanup.push(temporary.cleanup, opened.close);
  if (key) await opened.secrets.set('google', key);
  const call = <T = IndexStatus>(path: string, method = 'GET', body?: unknown) => dispatch(opened.routes, new Request(`http://lumen.test${path}`, {
    method, headers: body === undefined ? undefined : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  })) as Promise<T>;
  setSettings(opened.store, LOCAL);
  return {
    ...opened, google, local, key, call,
    status: () => call('/api/embeddings/status'),
    index: () => call<{ indexed: number; skipped: number; total: number; stopped?: boolean }>('/api/embeddings/index', 'POST', {}),
    choose: (body: unknown = AGREE) => call('/api/embeddings/cloud', 'POST', body),
    notes: (...titles: string[]) => opened.store.createRecords(NOTE, titles.map((title) => ({ title }))),
    vectors: () => opened.db.query('SELECT model, count(*) AS n, max(length(vector)) AS bytes FROM embeddings GROUP BY model ORDER BY model').all() as { model: string; n: number; bytes: number }[],
    used: () => opened.db.query("SELECT model, input_tokens AS tokens, cost_nanos AS nanos, error_code AS error FROM ai_usage WHERE provider = 'google' ORDER BY id").all() as { model: string; tokens: number; nanos: number; error: string | null }[],
  };
}

/** The index alone, with its background work and short waits. */
function keeper(home: string, google: ReturnType<typeof fakeGoogle>, local = ollama(), access: Partial<CloudAccess> = {}, usage?: UsageStore) {
  const db = openDatabase(databasePath(home));
  const store = new Store(db);
  const service = new EmbeddingService(store, local.fetch, undefined, undefined, usage, PACE, {
    key: async () => 'test-key', current: () => true, has: async () => true, budget: async () => ({ monthly: null, currency: 'USD', quote: null, spent: 0, uncounted: 0 }), fetch: google.fetch, ...access,
  });
  let closed = false;
  const close = () => { if (!closed) { closed = true; service.close(); db.close(); } };
  cleanup.push(close);
  const add = (n: number, title = 'Record') => store.createRecords(NOTE, Array.from({ length: n }, (_, i) => ({ title: `${title} ${i}` })));
  const ask = async (question: string) => {
    let found: QuestionSearch | undefined;
    let missed = 0;
    const ids = await service.rankQuestion(question, null, 5, undefined, undefined, () => { missed += 1; }, (search) => { found = search; });
    return { ids, found, missed };
  };
  return { store, service, add, ask, close };
}
function fresh(google: ReturnType<typeof fakeGoogle>, local?: ReturnType<typeof ollama>, access?: Partial<CloudAccess>, usage?: UsageStore) {
  const { home, cleanup: remove } = temporaryHome();
  cleanup.push(remove);
  const opened = keeper(home, google, local, access, usage);
  setSettings(opened.store, LOCAL);
  return { home, ...opened };
}
async function until(service: EmbeddingService, done: (status: IndexStatus) => boolean, ms = 20_000) {
  const end = Date.now() + ms;
  while (!done(service.status())) {
    if (Date.now() > end) throw new Error(`Not reached: ${JSON.stringify(service.status())}`);
    await Bun.sleep(1);
  }
  return service.status();
}
const inUse = (total: number) => (status: IndexStatus) => status.provider === 'google' && status.state === 'ready' && status.ready === total && !status.next;

describe('nothing leaves without a confirmation', () => {
  test('the offer names who gets how many records and the cost, and sends nothing', async () => {
    const lumen = await app();
    lumen.notes('One', 'Two');
    lumen.store.createRecords(NOTE, [{ title: 'Three', body: 'x'.repeat(19_000) }]);
    const [offer] = await lumen.call<CloudOffer[]>('/api/embeddings/cloud');
    expect(offer).toMatchObject({ provider: 'google', company: 'Google', host: HOST, key: true });
    const [two, one] = offer!.models;
    expect(two).toMatchObject({ id: 'gemini-embedding-2', price: 0.2, records: 3 });
    expect(one).toMatchObject({ id: 'gemini-embedding-001', price: 0.15, records: 3 });
    // The long record counts only as far as it is sent.
    expect(two!.tokens).toBeGreaterThan(5_333);
    expect(two!.tokens).toBeLessThan(5_600);
    expect(two!.costUsd).toBeCloseTo(two!.tokens * 0.2 / 1e6, 10);
    expect(lumen.google.sent).toHaveLength(0);
  });

  test('not confirmed: no way to choose the model sends a record or a question', async () => {
    const lumen = await app();
    lumen.notes('Private');
    await expect(lumen.call('/api/settings', 'PUT', { values: { 'embeddings.provider': 'google', 'embeddings.model': GEMINI.model } })).rejects.toMatchObject({ code: 'embeddings_consent_required', status: 409 });
    for (const body of [GEMINI, { ...GEMINI, consent: 'true' }, { ...GEMINI, consent: false }]) await expect(lumen.choose(body)).rejects.toMatchObject({ code: 'embeddings_consent_required' });
    await expect(lumen.choose({ ...AGREE, provider: 'openai' })).rejects.toMatchObject({ code: 'unknown_provider' });
    await expect(lumen.choose({ ...AGREE, model: '../other' })).rejects.toMatchObject({ code: 'invalid_model' });
    expect(await lumen.status()).toMatchObject({ provider: 'ollama' });
    expect((await lumen.status()).next).toBeUndefined();
    // Even a database that names the model, without the confirmation, sends nothing.
    lumen.store.setSetting('embeddings.provider', 'google');
    lumen.store.setSetting('embeddings.model', GEMINI.model);
    expect(await lumen.status()).toMatchObject({ provider: 'google', state: 'unavailable', reason: 'embeddings_consent_required' });
    await expect(lumen.index()).rejects.toMatchObject({ code: 'embeddings_consent_required' });
    // A confirmation for one model does not count for another.
    lumen.store.setSetting('embeddings.cloud', JSON.stringify({ provider: 'google', model: 'gemini-embedding-001' }));
    await expect(lumen.index()).rejects.toMatchObject({ code: 'embeddings_consent_required' });
    expect(lumen.google.sent).toHaveLength(0);
  });

  test('no key: nothing is saved or sent', async () => {
    const lumen = await app(fakeGoogle(), null);
    lumen.notes('Private');
    expect((await lumen.call<CloudOffer[]>('/api/embeddings/cloud'))[0]!.key).toBe(false);
    await expect(lumen.choose()).rejects.toMatchObject({ code: 'key_missing' });
    expect((await lumen.status()).next).toBeUndefined();
    expect(lumen.google.sent).toHaveLength(0);
  });

  test('a key removed later stops it, and says so', async () => {
    const lumen = await app();
    lumen.notes('One');
    await lumen.choose();
    await lumen.secrets.delete('google');
    await expect(lumen.index()).rejects.toMatchObject({ code: 'key_missing' });
    // A key saved later, perhaps for chat alone, does not go on with it.
    expect((await lumen.status()).next).toBeUndefined();
    await lumen.secrets.set('google', canaryKey(['AI', 'za']));
    await lumen.index();
    expect(await lumen.status()).toMatchObject({ provider: 'ollama', ready: 1 });
    expect(lumen.google.sent).toHaveLength(0);
    expect(lumen.used()).toEqual([]);
  });

  test('choosing something else while the key is read sends nothing, and a new choice needs a new confirmation', async () => {
    const google = fakeGoogle();
    const asked = Promise.withResolvers<void>();
    const key = Promise.withResolvers<string>();
    const { store, service, add } = fresh(google, undefined, { key: () => { asked.resolve(); return key.promise; } });
    add(3);
    await service.chooseCloud(AGREE);
    service.start();
    await asked.promise;
    setSettings(store, { 'embeddings.provider': 'off', 'embeddings.model': '' });
    key.resolve('test-key');
    await Bun.sleep(50);
    expect(google.sent).toHaveLength(0);
    expect(service.status()).toEqual({ provider: 'off', model: '', state: 'off', ready: 0, total: 3 });
    // Choosing the first model again does not bring the old confirmation back.
    setSettings(store, LOCAL);
    expect(service.status().next).toBeUndefined();
  });

  test('only a person makes the system ask for the key: the index waits for it, and one changed meanwhile is not sent', async () => {
    const google = fakeGoogle();
    let allowed = false;
    let changed = false;
    const uses: string[] = [];
    const access: Partial<CloudAccess> = {
      key: async (_name, use) => {
        uses.push(use);
        if (!allowed) throw new LumenError(use === 'person' ? 'key_denied' : 'key_waiting', 409);
        return 'test-key';
      },
      current: () => !changed,
    };
    const { home, service, add, close } = fresh(google, undefined, access);
    add(3);
    await service.chooseCloud(AGREE);
    service.start();
    const waits = (reason: string) => (status: IndexStatus) => status.next?.reason === reason;
    await until(service, waits('key_waiting'));
    expect(uses.filter((use) => use === 'person')).toHaveLength(1);
    // The same after a restart, when no key has been read yet.
    close();
    uses.length = 0;
    const again = keeper(home, google, undefined, access);
    again.service.start();
    await until(again.service, waits('key_waiting'));
    expect(new Set(uses)).toEqual(new Set(['background']));
    allowed = changed = true;
    await expect(again.service.index(null)).rejects.toMatchObject({ code: 'key_changed' });
    expect(uses).toContain('person');
    expect(google.sent).toHaveLength(0);
    changed = false;
    await until(again.service, inUse(3));
  });

  test('the whole index reads the keychain once, and nothing reads it by itself after a restart', async () => {
    const temporary = temporaryHome();
    const google = fakeGoogle();
    const kept = memoryKeychain();
    let reads = 0;
    const keychain = { ...kept, get: (entry: Parameters<typeof kept.get>[0]) => { reads += 1; return kept.get(entry); } };
    const open = (autopilot: boolean) => {
      const opened = openApp(temporary.home, { keychain, localFetch: ollama().fetch, fetch: google.fetch, logsPath: ':memory:', autopilot });
      const call = <T = IndexStatus>(path: string, method = 'GET', body?: unknown) => dispatch(opened.routes, new Request(`http://lumen.test${path}`, {
        method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
      })) as Promise<T>;
      return { ...opened, call };
    };
    cleanup.push(temporary.cleanup);
    const first = open(false);
    await first.secrets.set('google', canaryKey(['AI', 'za']));
    setSettings(first.store, LOCAL);
    first.store.createRecords(NOTE, Array.from({ length: 60 }, (_, i) => ({ title: `Record ${i}` })));
    // Looking at what it would cost asks for nothing.
    await first.call('/api/embeddings/cloud');
    const before = reads;
    first.close();

    const second = open(false);
    await second.call('/api/embeddings/cloud', 'POST', AGREE);
    await second.call('/api/embeddings/index', 'POST', {});
    expect(await second.call('/api/embeddings/status')).toMatchObject({ ...GEMINI, state: 'ready', ready: 60 });
    expect(google.sent.length).toBeGreaterThan(3);
    expect(reads - before).toBe(1);
    second.close();

    const third = open(true);
    cleanup.push(third.close);
    const sent = google.sent.length;
    third.store.createRecords(NOTE, [{ title: 'Later' }]);
    for (let i = 0; i < 400 && (await third.call('/api/embeddings/status')).reason !== 'key_waiting'; i += 1) await Bun.sleep(50);
    expect((await third.call('/api/embeddings/status')).reason).toBe('key_waiting');
    expect(reads - before).toBe(1);
    expect(google.sent).toHaveLength(sent);
    // The index button is a person's.
    await third.call('/api/embeddings/index', 'POST', {});
    expect(await third.call('/api/embeddings/status')).toMatchObject({ state: 'ready', ready: 61 });
    expect(reads - before).toBe(2);
  }, 60_000);
});

describe('a choice saved while the index button works stops it after the request that is running', () => {
  const OTHER = { 'embeddings.provider': 'ollama', 'embeddings.model': 'other-embed' };
  const many = (lumen: Awaited<ReturnType<typeof app>>) => lumen.notes(...Array.from({ length: 100 }, (_, i) => `Record ${i}`));
  const changes: Record<string, (lumen: Awaited<ReturnType<typeof app>>) => unknown> = {
    Off: (lumen) => setSettings(lumen.store, { 'embeddings.provider': 'off' }),
    'another model': (lumen) => setSettings(lumen.store, OTHER),
    'another address': (lumen) => lumen.store.setSetting('local.ollama.baseURL', 'http://127.0.0.1:12345/v1'),
  };
  for (const [name, change] of Object.entries(changes)) {
    test(`a model on this computer: ${name}`, async () => {
      const lumen = await app();
      many(lumen);
      lumen.local.during = () => change(lumen);
      expect(await lumen.index()).toEqual({ indexed: 16, skipped: 0, total: 100, stopped: true });
      expect(lumen.local.requests).toBe(1);
      // What was finished stays.
      expect(lumen.vectors()).toMatchObject([{ model: 'tiny-embed', n: 16 }]);
    });
  }

  test('the finished part is used again when the first model comes back', async () => {
    const lumen = await app();
    many(lumen);
    lumen.local.during = () => setSettings(lumen.store, { 'embeddings.provider': 'off' });
    await lumen.index();
    lumen.local.during = undefined;
    setSettings(lumen.store, LOCAL);
    expect(await lumen.index()).toMatchObject({ indexed: 84, total: 100 });
    expect(new Set(lumen.local.texts).size).toBe(100);
    expect(lumen.local.texts).toHaveLength(100);
  });

  const { 'another address': _, ...cloud } = changes;
  for (const [name, change] of Object.entries({ ...cloud, Stop: (lumen: Awaited<ReturnType<typeof app>>) => lumen.call(STOP, 'DELETE') })) {
    test(`Google while its index is built: ${name}`, async () => {
      const lumen = await app();
      many(lumen);
      await lumen.choose();
      lumen.google.reply = async (sent) => { await change(lumen); return vectorsFor(sent); };
      expect(await lumen.index()).toEqual({ indexed: 16, skipped: 0, total: 100, stopped: true });
      expect(lumen.google.sent).toHaveLength(1);
      expect(lumen.local.requests).toBe(0);
      expect((await lumen.status()).next).toBeUndefined();
      expect((await lumen.status()).provider).not.toBe('google');
    });
  }

  for (const [name, change] of Object.entries(cloud)) {
    test(`Google in use: ${name}`, async () => {
      const lumen = await app();
      lumen.notes('First');
      await lumen.choose();
      await lumen.index();
      expect(await lumen.status()).toMatchObject({ ...GEMINI, state: 'ready' });
      many(lumen);
      const before = lumen.google.sent.length;
      lumen.google.reply = async (sent) => { await change(lumen); return vectorsFor(sent); };
      expect(await lumen.index()).toMatchObject({ indexed: 16, total: 101, stopped: true });
      expect(lumen.google.sent).toHaveLength(before + 1);
      expect(lumen.local.requests).toBe(0);
    });
  }

  test('a run that fails because of the new choice stays quiet, and one that fails by itself does not', async () => {
    const lumen = await app();
    many(lumen);
    lumen.local.during = () => { setSettings(lumen.store, OTHER); throw new Error('connection refused'); };
    expect(await lumen.index()).toEqual({ indexed: 0, skipped: 0, total: 100, stopped: true });
    lumen.local.during = () => { throw new Error('connection refused'); };
    await expect(lumen.index()).rejects.toMatchObject({ code: 'embeddings_unavailable' });
  });
});

describe('what is sent', () => {
  test('the request has the documented form, the key only in its header, and no secrets from records', async () => {
    const lumen = await app();
    const secret = canaryKey(['s', 'k-']);
    lumen.notes('Harbour lamp', `Door code Authorization: Bearer ${secret}`);
    await lumen.choose();
    await lumen.index();
    const [first] = lumen.google.sent;
    expect(first).toMatchObject({ url: `https://${HOST}/v1beta/models/gemini-embedding-2:batchEmbedContents`, key: lumen.key, redirect: 'error', model: 'models/gemini-embedding-2' });
    expect(first!.requests[0]).toMatchObject({ outputDimensionality: 768 });
    expect(first!.requests[0]).not.toHaveProperty('taskType');
    expect(first!.texts[0]).toStartWith('title: none | text: ');
    expect(first!.texts[0]).toContain('Harbour lamp');
    expect(first!.body).not.toContain(secret);
    expect(first!.body).toContain('[redacted]');
    expect(first!.body + first!.url).not.toContain(lumen.key!);
  });

  test('the older model gets its task as a field', async () => {
    const google = fakeGoogle();
    const { service, add, ask } = fresh(google);
    add(2);
    await service.chooseCloud({ ...AGREE, model: 'gemini-embedding-001' });
    service.start();
    await until(service, inUse(2));
    await ask('Where?');
    expect(google.sent[0]!.requests[0]).toMatchObject({ model: 'models/gemini-embedding-001', taskType: 'RETRIEVAL_DOCUMENT', outputDimensionality: 768 });
    expect(google.sent.at(-1)!.requests).toMatchObject([{ taskType: 'RETRIEVAL_QUERY', content: { parts: [{ text: 'Where?' }] } }]);
  });

  test('its cost is in Usage and counts for the budget', async () => {
    const lumen = await app();
    lumen.notes('One', 'Two');
    await lumen.choose();
    await lumen.index();
    expect(lumen.used()).toEqual([{ model: 'gemini-embedding-2', tokens: 200, nanos: 40_000, error: null }]);
    expect(await lumen.call<object>('/api/insights/budget')).toMatchObject({ spent: 0.00004, unpriced: 0 });
  });
});

describe('a request that is given up after it left is in Usage, because Google may still count it', () => {
  const held = () => {
    const left = Promise.withResolvers<void>();
    const google = fakeGoogle((_sent, signal) => { left.resolve(); return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))); });
    const used: { tokens?: number; error?: string }[] = [];
    const usage = { record: (...[, , , tokens, , , more]: Parameters<UsageStore['record']>) => { used.push({ tokens: tokens?.inputTokens, error: more?.errorCode }); } } as unknown as UsageStore;
    return { left, google, used, ...fresh(google, undefined, undefined, usage) };
  };
  const ways: Record<string, (opened: ReturnType<typeof held>) => unknown> = {
    Stop: ({ service }) => service.stopCloud(GEMINI.provider, GEMINI.model),
    Off: ({ store }) => setSettings(store, { 'embeddings.provider': 'off' }),
    'closing Lumen': ({ close }) => close(),
  };
  for (const [name, giveUp] of Object.entries(ways)) {
    test(name, async () => {
      const opened = held();
      opened.add(3);
      await opened.service.chooseCloud(AGREE);
      opened.service.start();
      await opened.left.promise;
      await giveUp(opened);
      const cloud = () => opened.used.filter(({ error }) => error === 'cancelled');
      for (let i = 0; i < 200 && !cloud().length; i += 1) await Bun.sleep(5);
      await Bun.sleep(20);
      expect(cloud()).toEqual([{ tokens: expect.any(Number), error: 'cancelled' }]);
      expect(cloud()[0]!.tokens).toBeGreaterThan(0);
      expect(opened.google.sent).toHaveLength(1);
    });
  }
});

describe('the new index is built beside the old one', () => {
  test('the old one answers until the new one is complete, also over a restart, and then questions use the same model', async () => {
    const google = fakeGoogle(async (sent) => { await Bun.sleep(3); return vectorsFor(sent); });
    const local = ollama();
    const first = fresh(google, local);
    first.add(120);
    first.service.start();
    await until(first.service, (status) => status.state === 'ready');
    await first.service.chooseCloud(AGREE);
    await until(first.service, (status) => (status.next?.ready ?? 0) >= 24);
    const during = await first.ask('Record 7');
    expect(during.found).toEqual({ used: 'meaning', ready: 120, total: 120 });
    expect(local.texts.at(-1)).toBe('Record 7');
    expect(google.texts().some((text) => text.includes('query:'))).toBe(false);
    const done = first.service.status().next!.ready;
    first.close();
    await Bun.sleep(20);
    const sent = google.texts().length;

    const second = keeper(first.home, google, local);
    expect(second.service.status()).toMatchObject({ provider: 'ollama', ready: 120, next: { ...GEMINI, total: 120 } });
    second.service.start();
    await until(second.service, inUse(120));
    // Only what was not saved is sent after the restart.
    expect(google.texts().length - sent).toBeLessThanOrEqual(120 - done);
    const after = await second.ask('Record 7');
    expect(after.found).toEqual({ used: 'meaning', ready: 120, total: 120 });
    expect(google.texts().at(-1)).toBe('task: search result | query: Record 7');
    expect(second.store.getRecord(after.ids[0]!).data.title).toBe('Record 7');
    // New and changed records go on by themselves.
    second.add(1, 'Later');
    await until(second.service, inUse(121));
  });

  test('a deleted record leaves both indexes', async () => {
    const lumen = await app();
    const [gone] = lumen.notes('Gone', 'Kept');
    await lumen.index();
    await lumen.choose();
    await lumen.index();
    expect(lumen.vectors().map(({ model, n }) => [model, n])).toEqual([['gemini-embedding-2', 2], ['tiny-embed', 2]]);
    lumen.store.deleteRecord(gone!.id);
    expect(lumen.vectors().map(({ model, n }) => [model, n])).toEqual([['gemini-embedding-2', 1], ['tiny-embed', 1]]);
  });

  test('stopping keeps the old one, and going back to a local model sends nothing more', async () => {
    const lumen = await app();
    lumen.notes('One');
    await lumen.index();
    await lumen.choose();
    expect((await lumen.call(STOP, 'DELETE')).next).toBeUndefined();
    await lumen.index();
    expect(lumen.google.sent).toHaveLength(0);
    await lumen.choose();
    await lumen.index();
    expect(await lumen.status()).toMatchObject({ ...GEMINI, state: 'ready', ready: 1 });
    const sent = lumen.google.sent.length;
    await lumen.call('/api/settings', 'PUT', { values: LOCAL });
    lumen.notes('Two');
    await lumen.index();
    expect(lumen.google.sent).toHaveLength(sent);
    expect(await lumen.status()).toMatchObject({ provider: 'ollama', ready: 2 });
  });

  describe('Stop pressed on a page that does not know yet that the index is in use', () => {
    const switched = async (first: Record<string, string>) => {
      const lumen = await app();
      setSettings(lumen.store, first);
      lumen.notes('One');
      await lumen.choose();
      await lumen.index();
      expect(await lumen.status()).toMatchObject({ ...GEMINI, state: 'ready', ready: 1 });
      return lumen;
    };
    /** Nothing asks Google any more, not even after a restart of the choice. */
    const quiet = async (lumen: Awaited<ReturnType<typeof app>>) => {
      const sent = lumen.google.sent.length;
      lumen.notes('Written after Stop');
      await lumen.index().catch(() => {});
      expect(lumen.google.sent).toHaveLength(sent);
      expect(lumen.store.getSetting('embeddings.cloud')).toBeNull();
      expect(lumen.store.getSetting('embeddings.next')).toBeNull();
    };

    test('the local model from before is used again', async () => {
      const lumen = await switched(LOCAL);
      expect(await lumen.call(STOP, 'DELETE')).toMatchObject({ provider: 'ollama', model: 'tiny-embed' });
      await quiet(lumen);
      expect(await lumen.status()).toMatchObject({ provider: 'ollama', ready: 2 });
    });

    test('it is off again when it was off before', async () => {
      const lumen = await switched({ 'embeddings.provider': 'off', 'embeddings.model': '' });
      expect(await lumen.call(STOP, 'DELETE')).toMatchObject({ provider: 'off', state: 'off' });
      await quiet(lumen);
    });

    test('an agreement that does not say what was before it ends with Off', async () => {
      const lumen = await switched(LOCAL);
      lumen.store.setSetting('embeddings.cloud', JSON.stringify(GEMINI));
      expect(await lumen.call(STOP, 'DELETE')).toMatchObject({ provider: 'off', state: 'off' });
      await quiet(lumen);
    });

    test('another Google model that was agreed to is used again, and nothing goes to the stopped one', async () => {
      const lumen = await switched(LOCAL);
      const older = { ...GEMINI, model: 'gemini-embedding-001' };
      await lumen.choose({ ...older, consent: true });
      await lumen.index();
      expect(await lumen.status()).toMatchObject(older);
      const status = await lumen.call(`/api/embeddings/next?${new URLSearchParams(older)}`, 'DELETE');
      expect(status).toMatchObject({ ...GEMINI, state: 'ready' });
      const sent = lumen.google.sent.length;
      lumen.notes('Later');
      await lumen.index();
      expect(lumen.google.sent.slice(sent).map(({ model }) => model)).toEqual(['models/gemini-embedding-2']);
    });

    test('Stop without a model is refused, and Stop for a model that is not the one in use changes nothing in use', async () => {
      const lumen = await switched(LOCAL);
      for (const query of ['', '?provider=google', '?model=gemini-embedding-2']) await expect(lumen.call(`/api/embeddings/next${query}`, 'DELETE')).rejects.toMatchObject({ code: 'invalid_request' });
      expect(await lumen.call('/api/embeddings/next?provider=google&model=gemini-embedding-001', 'DELETE')).toMatchObject({ ...GEMINI, state: 'ready' });
    });

    test('a request on its way ends, and its answer is not kept', async () => {
      const google = fakeGoogle();
      const { store, service, add } = fresh(google);
      add(2);
      await service.chooseCloud(AGREE);
      service.start();
      await until(service, inUse(2));
      const waiting = Promise.withResolvers<AbortSignal>();
      google.reply = (_sent, signal) => { waiting.resolve(signal); return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))); };
      add(1, 'On its way');
      const signal = await waiting.promise;
      service.stopCloud(GEMINI.provider, GEMINI.model);
      for (let i = 0; i < 200 && !signal.aborted; i += 1) await Bun.sleep(5);
      expect(signal.aborted).toBe(true);
      const sent = google.sent.length;
      add(1, 'Later');
      await until(service, (status) => status.provider === 'ollama' && status.ready === 4);
      expect(google.sent).toHaveLength(sent);
      expect(store.db.query("SELECT count(*) AS n FROM embeddings WHERE model = 'gemini-embedding-2'").get()).toEqual({ n: 2 });
    });
  });

  test('one record Google refuses does not hold the others back', async () => {
    const google = fakeGoogle((sent) => sent.texts.some((text) => text.includes('Refused')) ? new Response('{}', { status: 400 }) : vectorsFor(sent));
    const { service, add, ask } = fresh(google);
    add(20);
    add(1, 'Refused');
    add(20, 'More');
    await service.chooseCloud(AGREE);
    service.start();
    const status = await until(service, (now) => now.provider === 'google' && !now.next);
    expect(status).toMatchObject({ ready: 40, total: 41 });
    expect((await ask('More 3')).found).toEqual({ used: 'meaning', ready: 40, total: 41 });
  });
});

describe('answers that are refused', () => {
  test("another model's vectors never join the index", async () => {
    for (const size of [3072, 256]) {
      const lumen = await app(fakeGoogle((sent) => vectorsFor(sent, size)));
      lumen.notes('One');
      await lumen.index();
      await lumen.choose();
      await expect(lumen.index()).rejects.toMatchObject({ code: 'embeddings_invalid_response' });
      expect(lumen.vectors()).toEqual([{ model: 'tiny-embed', n: 1, bytes: 8 }]);
      expect(await lumen.status()).toMatchObject({ provider: 'ollama', state: 'ready', next: { state: 'unavailable', ready: 0 } });
    }
  });

  test('another host answering is refused, and the key goes to no other address', async () => {
    const lumen = await app(fakeGoogle((sent) => Object.defineProperty(vectorsFor(sent), 'url', { value: 'https://elsewhere.example/v1beta' })));
    lumen.notes('One');
    await lumen.choose();
    await expect(lumen.index()).rejects.toMatchObject({ code: 'provider_error' });
    expect(lumen.vectors()).toEqual([]);
    // A redirect is never followed.
    expect(lumen.google.sent.every((sent) => sent.redirect === 'error' && new URL(sent.url).host === HOST)).toBe(true);
  });

  test('a wrong key is called that, and nothing Google says about it is kept', async () => {
    const lumen = await app();
    lumen.google.reply = () => Response.json({ error: { message: `API key ${lumen.key} not valid`, details: [{ reason: 'API_KEY_INVALID' }] } }, { status: 400 });
    lumen.notes('One');
    await lumen.choose();
    await expect(lumen.index()).rejects.toMatchObject({ code: 'provider_auth' });
    expect((await lumen.status()).next).toMatchObject({ state: 'unavailable', reason: 'provider_auth' });
    expect(JSON.stringify([lumen.logger.list({ limit: 100 }), lumen.used()])).not.toContain(lumen.key!);
    expect(lumen.used()).toMatchObject([{ tokens: 0, nanos: 0, error: 'provider_auth' }]);
  });
});

describe('budget, limits and no connection', () => {
  test('over budget: nothing is sent, the reason is shown, and a higher budget goes on', async () => {
    const lumen = await app();
    lumen.notes('One');
    lumen.db.run("INSERT INTO ai_usage (ts, operation, provider, model, cost_nanos) VALUES (?, 'ask', 'openai', 'gpt', 1000000000)", [Date.now()]);
    await lumen.call('/api/insights/budget', 'PUT', { monthly: 1, currency: 'USD' });
    await lumen.choose();
    await expect(lumen.index()).rejects.toMatchObject({ code: 'embeddings_budget' });
    expect((await lumen.status()).next).toMatchObject({ state: 'unavailable', reason: 'embeddings_budget' });
    // A budget in another currency without an exchange rate cannot be checked, so nothing is sent either.
    await lumen.call('/api/insights/budget', 'PUT', { monthly: 1_000_000, currency: 'VND' });
    await expect(lumen.index()).rejects.toMatchObject({ code: 'embeddings_budget_unknown' });
    expect(lumen.google.sent).toHaveLength(0);
    expect(lumen.used()).toEqual([]);
    await lumen.call('/api/insights/budget', 'PUT', { monthly: 2, currency: 'USD' });
    await lumen.index();
    expect(await lumen.status()).toMatchObject({ ...GEMINI, state: 'ready', ready: 1 });
  });

  test('a rate limit waits as long as Google asks, and goes on with requests of the same size', async () => {
    const google = fakeGoogle();
    const at: number[] = [];
    google.reply = (sent) => {
      at.push(performance.now());
      return at.length === 2 ? new Response('', { status: 429, headers: { 'retry-after': '40' } }) : vectorsFor(sent);
    };
    const { service, add } = fresh(google);
    add(30);
    await service.chooseCloud(AGREE);
    service.start();
    const waiting = await until(service, (status) => status.next?.state === 'unavailable');
    expect(waiting.next).toMatchObject({ reason: 'provider_rate_limited', retryAt: expect.any(Number), ready: 8 });
    await until(service, inUse(30));
    // 40 seconds are 120 ms here.
    expect(at[2]! - at[1]!).toBeGreaterThanOrEqual(115);
    expect(google.sent.map((sent) => sent.texts.length).slice(0, 4)).toEqual([8, 8, 8, 8]);
  });

  test('without a connection a question is answered by words and says why, and the index goes on later', async () => {
    const google = fakeGoogle();
    const { service, add, ask } = fresh(google);
    add(10);
    await service.chooseCloud(AGREE);
    service.start();
    await until(service, inUse(10));
    google.reply = () => { throw new TypeError('fetch failed'); };
    expect(await ask('Record 3')).toEqual({ ids: [], missed: 1, found: { used: 'words', ready: 10, total: 10, reason: 'provider_error' } });
    add(4, 'Offline');
    expect(await until(service, (status) => status.state === 'unavailable')).toMatchObject({ reason: 'provider_error', ready: 10, total: 14 });
    google.reply = (sent) => vectorsFor(sent);
    await until(service, inUse(14));
  });

  test('over budget a question goes by words too, and is not sent', async () => {
    const google = fakeGoogle();
    let monthly: number | null = null;
    // Half of it is known, and the limit counts the other half too.
    const { service, add, ask } = fresh(google, undefined, { budget: async () => ({ monthly, currency: 'USD', quote: null, spent: 2.5, uncounted: 2.5 }) });
    add(2);
    await service.chooseCloud(AGREE);
    service.start();
    await until(service, inUse(2));
    monthly = 5;
    const sent = google.sent.length;
    expect(await ask('Private question')).toMatchObject({ ids: [], missed: 1, found: { used: 'words', reason: 'embeddings_budget' } });
    expect(google.sent).toHaveLength(sent);
  });
});
