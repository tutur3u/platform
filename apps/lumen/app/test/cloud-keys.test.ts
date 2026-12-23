import { Database } from 'bun:sqlite';
import { afterEach, describe, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import type { CloudAccess } from '../src/embeddings/cloud';
import { EmbeddingService } from '../src/embeddings/service';
import type { IndexStatus } from '../src/embeddings/types';
import { LumenError } from '../src/errors';
import { databasePath } from '../src/paths';
import { SecretStore } from '../src/secrets/store';
import { dispatch } from '../src/server/router';
import { setSettings } from '../src/settings';
import { fakeGoogle } from './fake-google';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

/** One second of Lumen's waits is 1 ms here, so an hour is 3.6 seconds. */
const PACE = 0.001;
const HOUR = 3_600;
const AGREE = { provider: 'google', model: 'gemini-embedding-2', consent: true };
const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

/** The real key store over a keychain that counts how often it is read. Each read can be a password prompt on a Mac. */
async function lumen(records: number, options: { answer?: 'allow' | 'deny' | 'leave'; budget?: { monthly: number | null }; meanwhile?: (store: Store) => void } = {}) {
  const { home, cleanup: remove } = temporaryHome();
  const chain = memoryKeychain();
  const count = { reads: 0, answer: options.answer ?? 'allow' };
  const keychain = { ...chain, get: async (query: Parameters<typeof chain.get>[0]) => {
    count.reads += 1;
    if (count.answer === 'deny') throw Object.assign(new Error('User canceled the operation.'), { code: 'ERR_SECRETS_USER_CANCELED' });
    if (count.answer === 'leave') return new Promise<string | null>(() => {});
    return chain.get(query);
  } };
  const secrets = new SecretStore(home, keychain);
  const key = canaryKey(['AI', 'za']);
  await secrets.set('google', key);
  const db = openDatabase(databasePath(home));
  const store = new Store(db);
  const google = fakeGoogle();
  const budget = options.budget ?? { monthly: null };
  const access: CloudAccess = {
    key: (name, use) => secrets.get(name, use), current: (name, value) => secrets.isCurrent(name, value), has: (name) => secrets.has(name),
    budget: async () => { options.meanwhile?.(store); return { ...budget, currency: 'USD', quote: null, spent: 1, uncounted: 0 }; }, fetch: google.fetch,
  };
  const service = new EmbeddingService(store, undefined, undefined, undefined, undefined, PACE, access);
  cleanup.push(remove, () => { service.close(); db.close(); });
  setSettings(store, { 'embeddings.provider': 'off', 'embeddings.model': '' });
  const add = (n: number, title = 'Record') => store.createRecords('default-notes', Array.from({ length: n }, (_, i) => ({ title: `${title} ${i}` })));
  add(records);
  const until = async (done: (status: IndexStatus) => boolean) => {
    for (const end = Date.now() + 20_000; !done(service.status()); await Bun.sleep(2)) {
      if (Date.now() > end) throw new Error(`Not reached: ${JSON.stringify(service.status())}`);
    }
  };
  // Another process of Lumen, such as the command line, has its own store for the same folder.
  return { home, store, service, google, count, secrets, add, until, budget, key, elsewhere: () => new SecretStore(home, keychain) };
}
const complete = (total: number) => (status: IndexStatus) => status.provider === 'google' && status.ready === total && !status.next;

describe('how often the keychain is read', () => {
  test('once for 500 records and the edits after them', async () => {
    const { service, google, count, add, until } = await lumen(500);
    await service.chooseCloud(AGREE);
    service.start();
    await until(complete(500));
    expect(google.sent.length).toBeGreaterThan(30);
    for (let i = 1; i <= 5; i += 1) {
      add(1, 'Edit');
      await until(complete(500 + i));
    }
    expect(count.reads).toBe(1);
  }, 60_000);

  for (const [answer, how] of [['deny', 'refuses'], ['leave', 'leaves the prompt open']] as const) {
    test(`once in an hour when the person ${how}, and nothing is sent`, async () => {
      const { service, google, count } = await lumen(20, { answer });
      await service.chooseCloud(AGREE);
      service.start();
      await Bun.sleep(HOUR);
      expect(count.reads).toBe(1);
      expect(google.sent).toHaveLength(0);
      expect(service.status().next).toMatchObject({ state: 'unavailable', reason: 'key_waiting', ready: 0 });
      if (answer === 'leave') return;
      // The index button is a person's, so it asks once more, and then the rest goes on by itself.
      count.answer = 'allow';
      await service.index(null);
      expect(count.reads).toBe(2);
      expect(service.status()).toMatchObject({ provider: 'google', ready: 20 });
    }, 30_000);
  }

  test('not by the index when the budget is used up, neither in the background nor for the button', async () => {
    // The key was refused when the model was chosen, so it is not in memory and every use of it would ask again.
    const { service, google, count, budget } = await lumen(20, { answer: 'deny', budget: { monthly: 1 } });
    await service.chooseCloud(AGREE);
    service.start();
    await Bun.sleep(HOUR);
    await expect(service.index(null)).rejects.toMatchObject({ code: 'embeddings_budget' });
    expect(count.reads).toBe(1);
    expect(google.sent).toHaveLength(0);
    expect(service.status().next).toMatchObject({ state: 'unavailable', reason: 'embeddings_budget' });
    budget.monthly = 2;
    count.answer = 'allow';
    await service.index(null);
    expect(count.reads).toBe(2);
    expect(service.status()).toMatchObject({ provider: 'google', ready: 20 });
  }, 30_000);
});

describe('a key that is removed or replaced', () => {
  for (const where of ['here', 'by another process'] as const) {
    test(`removed ${where}: the very next request is not sent, and a key saved later does not go on by itself`, async () => {
      const { service, store, google, secrets, elsewhere, add, until } = await lumen(100);
      const other = where === 'here' ? secrets : elsewhere();
      await service.chooseCloud(AGREE);
      const answer = google.reply;
      let removed = 0;
      google.reply = async (sent, signal) => {
        if (google.sent.length === 3) { await other.delete('google'); removed = google.sent.length; }
        return answer(sent, signal);
      };
      service.start();
      await until((status) => !status.next);
      expect(removed).toBe(3);
      expect(google.sent).toHaveLength(3);
      expect(store.getSetting('embeddings.next')).toBeNull();
      await other.set('google', canaryKey(['AI', 'za']));
      add(5, 'Later');
      await Bun.sleep(100);
      expect(google.sent).toHaveLength(3);
      expect(service.status()).toMatchObject({ provider: 'off' });
    }, 30_000);
  }

  test('removed while nothing is left to send: the agreement for the index in use ends too', async () => {
    const { service, store, google, elsewhere, add, until } = await lumen(10);
    await service.chooseCloud(AGREE);
    service.start();
    await until(complete(10));
    const sent = google.sent.length;
    await elsewhere().delete('google');
    await until((status) => status.reason === 'embeddings_consent_required');
    expect(store.getSetting('embeddings.cloud')).toBeNull();
    await elsewhere().set('google', canaryKey(['AI', 'za']));
    add(5, 'Later');
    await Bun.sleep(100);
    expect(google.sent).toHaveLength(sent);
    // A new yes is all it needs.
    await service.chooseCloud(AGREE);
    await until(complete(15));
  }, 30_000);

  test('replaced by another process: the old key is not sent again, and the new one waits for a person', async () => {
    const { service, google, count, elsewhere, add, until } = await lumen(10);
    await service.chooseCloud(AGREE);
    service.start();
    await until(complete(10));
    const sent = google.sent.length;
    const next = canaryKey(['AI', 'za']);
    await elsewhere().set('google', next);
    add(1, 'Later');
    await until((status) => status.reason === 'key_waiting');
    expect(google.sent).toHaveLength(sent);
    expect(count.reads).toBe(1);
    await service.index(null);
    expect(count.reads).toBe(2);
    expect(google.sent.at(-1)!.key).toBe(next);
    expect(service.status()).toMatchObject({ provider: 'google', ready: 11 });
  }, 30_000);
});

/** The whole app without its background work, over a keychain that can refuse to delete and answer late. */
function app() {
  const { home, cleanup: remove } = temporaryHome();
  const kept = memoryKeychain();
  const chain = { refuse: false, answer: Promise.resolve(), reads: 0, answered: 0 };
  const google = fakeGoogle();
  const opened = openApp(home, {
    keychain: { ...kept, get: async (query: Parameters<typeof kept.get>[0]) => { chain.reads += 1; await chain.answer; return kept.get(query); }, delete: async (query: Parameters<typeof kept.delete>[0]) => { if (chain.refuse) throw new Error('The keychain did not answer.'); return kept.delete(query); } },
    fetch: async (input, init) => {
      if (new URL(String(input)).host !== 'api.openai.com') return google.fetch(input, init);
      chain.answered += 1;
      return Response.json({ id: 'r', created_at: 1, model: 'm', output: [{ type: 'message', id: 'a', role: 'assistant', content: [{ type: 'output_text', text: 'In May.', annotations: [] }] }], usage: { input_tokens: 5, output_tokens: 5 } });
    },
    localFetch: async () => { throw new Error('connection refused'); }, logsPath: ':memory:',
  });
  cleanup.push(remove, opened.close);
  setSettings(opened.store, { 'embeddings.provider': 'off', 'embeddings.model': '' });
  const call = <T = IndexStatus>(path: string, method = 'GET', body?: unknown) => dispatch(opened.routes, new Request(`http://lumen.test${path}`, {
    method, headers: body === undefined ? undefined : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  })) as Promise<T>;
  return {
    home, store: opened.store, google, chain, call,
    notes: (title: string) => opened.store.createRecords('default-notes', [{ title }]),
    status: () => call('/api/embeddings/status'),
    choose: () => call('/api/embeddings/cloud', 'POST', AGREE),
    index: () => call<unknown>('/api/embeddings/index', 'POST', {}),
  };
}

describe('a key removed in Lumen ends the agreement before the removal starts, so one saved right after it is not used', () => {
  type Lumen = ReturnType<typeof app>;
  const save = (lumen: Lumen) => lumen.call('/api/keys/google', 'PUT', { value: canaryKey(['AI', 'za']) });
  const ways: Record<string, (lumen: Lumen) => Promise<unknown>> = {
    'the key in use': async (lumen) => { await lumen.call('/api/keys/google', 'DELETE'); await save(lumen); },
    'the first key in the list': async (lumen) => { await lumen.call('/api/keys/google/slots/default', 'DELETE'); await save(lumen); },
    'a named key': async (lumen) => {
      const { id } = await lumen.call<{ id: string }>('/api/keys/google/slots', 'POST', { label: 'Other', value: canaryKey(['AI', 'za']) });
      await lumen.call('/api/keys/google/active', 'PUT', { slot: id });
      await lumen.call(`/api/keys/google/slots/${id}`, 'DELETE');
      await save(lumen);
    },
    'a keychain that refuses': async (lumen) => {
      lumen.chain.refuse = true;
      await expect(lumen.call('/api/keys/google', 'DELETE')).rejects.toBeInstanceOf(LumenError);
      lumen.chain.refuse = false;
      await save(lumen);
    },
    'a key kept in a file': async (lumen) => { await lumen.call('/api/keys/google', 'DELETE'); await save(lumen); },
    'the file with every key in it': async (lumen) => { await lumen.call('/api/key-store', 'PUT', { store: 'keychain' }); await save(lumen); },
  };
  for (const inUse of [false, true]) {
    for (const [name, remove] of Object.entries(ways)) {
      test(`${name}, ${inUse ? 'with Google in use' : 'while its index is built'}`, async () => {
        const lumen = app();
        await save(lumen);
        if (name.includes('file')) {
          await lumen.call('/api/key-store', 'PUT', { store: 'file' });
          await save(lumen);
        }
        lumen.notes('One');
        await lumen.choose();
        if (inUse) await lumen.index();
        expect((await lumen.status()).next?.provider ?? (await lumen.status()).provider).toBe('google');
        const sent = lumen.google.sent.length;
        await remove(lumen);
        expect(lumen.store.getSetting('embeddings.cloud')).toBeNull();
        expect(lumen.store.getSetting('embeddings.next')).toBeNull();
        lumen.notes('Later');
        await lumen.index().catch(() => {});
        expect(lumen.google.sent).toHaveLength(sent);
        // A new yes is all it needs.
        await lumen.choose();
        await lumen.index();
        expect(await lumen.status()).toMatchObject({ provider: 'google', state: 'ready', ready: 2 });
      });
    }
  }

  test('removing another key, or replacing the one in use, changes nothing', async () => {
    const lumen = app();
    await save(lumen);
    lumen.notes('One');
    await lumen.choose();
    await lumen.index();
    const { id } = await lumen.call<{ id: string }>('/api/keys/google/slots', 'POST', { label: 'Other', value: canaryKey(['AI', 'za']) });
    await lumen.call(`/api/keys/google/slots/${id}`, 'DELETE');
    await save(lumen);
    lumen.notes('Two');
    await lumen.index();
    expect(await lumen.status()).toMatchObject({ provider: 'google', state: 'ready', ready: 2 });
  });
});

describe('a key removed while another process holds the database', () => {
  const HOLD = "const { Database } = require('bun:sqlite'); const db = new Database(process.argv[1]); db.run('BEGIN IMMEDIATE'); console.log('held'); setTimeout(() => { db.run('COMMIT'); db.close(); }, Number(process.argv[2]));";
  /** Another process holds it for `ms`. Resolves once it does. */
  const hold = async (home: string, ms: number) => {
    const child = Bun.spawn([process.execPath, '-e', HOLD, databasePath(home), String(ms)], { stdout: 'pipe', stderr: 'inherit' });
    cleanup.push(() => child.kill());
    expect(new TextDecoder().decode((await child.stdout.getReader().read()).value)).toContain('held');
    return child;
  };
  const keys = (lumen: ReturnType<typeof app>) => lumen.call<{ providers: { name: string; slots: { set: boolean }[] }[] }>('/api/keys')
    .then(({ providers }) => providers.filter(({ slots }) => slots.some(({ set }) => set)).map(({ name }) => name).sort());
  const ready = async () => {
    const lumen = app();
    for (const name of ['google', 'openai']) await lumen.call(`/api/keys/${name}`, 'PUT', { value: canaryKey(name === 'google' ? ['AI', 'za'] : ['s', 'k-']) });
    lumen.notes('One');
    await lumen.choose();
    await lumen.index();
    return lumen;
  };

  test('waits, and removes it once the database is free', async () => {
    const lumen = await ready();
    const held = await hold(lumen.home, 1_000);
    const from = performance.now();
    await lumen.call('/api/keys/google', 'DELETE');
    expect(performance.now() - from).toBeGreaterThan(500);
    await held.exited;
    expect(await keys(lumen)).toEqual(['openai']);
    expect(lumen.store.getSetting('embeddings.cloud')).toBeNull();
  });

  for (const [name, path, method, body] of [
    ['the key in use', '/api/keys/google', 'DELETE', undefined], ['the first key in the list', '/api/keys/google/slots/default', 'DELETE', undefined],
    ['a key nothing was agreed for', '/api/keys/openai', 'DELETE', undefined], ['every key, with where they are kept', '/api/key-store', 'PUT', { store: 'file' }],
  ] as const) {
    test(`${name}: says that nothing was removed, keeps the key and the agreement, and works the second time`, async () => {
      const lumen = await ready();
      const agreed = lumen.store.getSetting('embeddings.cloud');
      expect(agreed).toContain('google');
      lumen.store.db.run('PRAGMA busy_timeout = 50');
      const other = new Database(databasePath(lumen.home));
      other.run('BEGIN IMMEDIATE');
      await expect(lumen.call(path, method, body)).rejects.toMatchObject({ code: 'key_removal_busy' });
      expect(await keys(lumen)).toEqual(['google', 'openai']);
      expect(lumen.store.getSetting('embeddings.cloud')).toBe(agreed);
      other.run('COMMIT');
      other.close();
      // Both still belong together: the index goes on.
      lumen.notes('Two');
      await lumen.index();
      expect(await lumen.status()).toMatchObject({ provider: 'google', state: 'ready', ready: 2 });
      await lumen.call(path, method, body);
      expect(await keys(lumen)).toEqual(name === 'the key in use' || name === 'the first key in the list' ? ['openai'] : name === 'a key nothing was agreed for' ? ['google'] : []);
      expect(lumen.store.getSetting('embeddings.cloud')).toBe(name === 'a key nothing was agreed for' ? agreed : null);
    });
  }

  test('removed by that process: the agreement ends once the database is free', async () => {
    const { home, store, service, google, elsewhere, add, until } = await lumen(10);
    await service.chooseCloud(AGREE);
    service.start();
    await until(complete(10));
    const sent = google.sent.length;
    store.db.run('PRAGMA busy_timeout = 1');
    const other = new Database(databasePath(home));
    other.run('BEGIN IMMEDIATE');
    await elsewhere().delete('google');
    await Bun.sleep(100);
    expect(store.getSetting('embeddings.cloud')).not.toBeNull();
    other.run('COMMIT');
    other.close();
    await until((status) => status.reason === 'embeddings_consent_required');
    expect(store.getSetting('embeddings.cloud')).toBeNull();
    add(1, 'Later');
    await Bun.sleep(100);
    expect(google.sent).toHaveLength(sent);
  }, 30_000);
});

describe('a record deleted for good before its text was sent is not sent', () => {
  test('while the system asks for the key', async () => {
    const lumen = app();
    await lumen.call('/api/keys/google', 'PUT', { value: canaryKey(['AI', 'za']) });
    const [gone] = lumen.notes('Private plan');
    lumen.notes('Kept');
    const answer = Promise.withResolvers<void>();
    lumen.chain.answer = answer.promise;
    await lumen.choose();
    const run = lumen.index().then(() => 'sent', (error: LumenError) => error.code);
    await Bun.sleep(50);
    const { token } = await lumen.call<{ token: string }>(`/api/records/${gone!.id}/erase`);
    await lumen.call(`/api/records/${gone!.id}/erase`, 'POST', { token, confirm: true });
    answer.resolve();
    expect(await run).toBe('record_erased');
    expect(lumen.google.sent).toHaveLength(0);
    // The next run goes on without it.
    await lumen.index();
    expect(lumen.google.texts().join()).toContain('Kept');
    expect(lumen.google.texts().join()).not.toContain('Private plan');
    expect(await lumen.status()).toMatchObject({ provider: 'google', state: 'ready', ready: 1 });
  });

  test('in the background, which goes on with the others at once', async () => {
    let gone = false;
    const { service, google, until } = await lumen(20, { meanwhile: (store) => {
      if (gone) return;
      gone = true;
      store.deleteRecord((store.db.query("SELECT id FROM records WHERE data LIKE '%Record 3\"%'").get() as { id: string }).id);
      store.markErasure();
    } });
    await service.chooseCloud(AGREE);
    service.start();
    await until(complete(19));
    expect(gone).toBe(true);
    expect(google.texts().some((text) => /Record 3$/m.test(text))).toBe(false);
    expect(google.texts()).toHaveLength(19);
  });
});

const MEANWHILE: [name: string, change: (lumen: ReturnType<typeof app>, id: string) => unknown, code: string][] = [
  ['None is saved', ({ store }) => setSettings(store, { 'default.ask.provider': 'off', 'default.ask.model': '' }), 'suggest_no_model'],
  ['another model is saved', ({ store }) => setSettings(store, { 'default.ask.model': 'gpt-other' }), 'suggest_model_changed'],
  ['a record is deleted for good', async ({ call }, id) => {
    const { token } = await call<{ token: string }>(`/api/records/${id}/erase`);
    await call(`/api/records/${id}/erase`, 'POST', { token, confirm: true });
  }, 'record_erased'],
];
test.each(MEANWHILE)('a question is not sent for the search either once %s while the system asks for the key', async (_name, change, code) => {
  const lumen = app();
  const { chain, google } = lumen;
  const save = (provider: string, value: string) => lumen.call(`/api/keys/${provider}`, 'PUT', { value });
  const ask = () => lumen.call('/api/collections/default-notes/ask', 'POST', { provider: 'openai', model: 'gpt-test', question: 'When does the harbour open?' }).then(() => 'answered', (error: LumenError) => error.code);
  const choose = () => setSettings(lumen.store, { 'default.ask.provider': 'openai', 'default.ask.model': 'gpt-test' });
  await save('google', canaryKey(['AI', 'za']));
  await save('openai', canaryKey());
  const [record] = lumen.notes('Harbour');
  lumen.notes('Willow');
  await lumen.choose();
  await lumen.index();
  choose();
  expect(await ask()).toBe('answered');
  // A new key has to be read before the next question.
  await save('google', canaryKey(['AI', 'za']));
  const counted = () => lumen.store.db.query('SELECT count(*) AS n FROM ai_usage').get();
  const before = [google.sent.length, chain.answered, counted()];
  const reads = chain.reads;
  const answer = Promise.withResolvers<void>();
  chain.answer = answer.promise;
  const outcome = ask();
  for (let i = 0; i < 1_000 && chain.reads === reads; i += 1) await Bun.sleep(5);
  expect(chain.reads).toBe(reads + 1);
  await change(lumen, record!.id);
  answer.resolve();
  expect(await outcome).toBe(code);
  expect([google.sent.length, chain.answered, counted()]).toEqual(before);
  // Nothing is wrong with the search, so the next question uses it at once.
  choose();
  expect(await ask()).toBe('answered');
  expect([google.sent.length, chain.answered]).toEqual([Number(before[0]) + 1, Number(before[1]) + 1]);
});
