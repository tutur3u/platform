import { afterEach, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { openApp } from '../src/app';
import { trackActivity } from '../src/chat/activity';
import { ASK, askContext } from '../src/generate/ask-context';
import type { RecordData } from '../src/domain/fields';
import { embeddingText } from '../src/embeddings/vectors';
import type { Fetch } from '../src/net/pinned-fetch';
import { dispatch } from '../src/server/router';
import { chatSse } from './fixtures/chat-sse';
import { memoryKeychain, temporaryHome, withoutOllamaChat } from './helpers';

const NOTE = 'default-notes';
const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()?.();
});

function open(localFetch: Fetch) {
  const temporary = temporaryHome();
  const app = openApp(temporary.home, { keychain: memoryKeychain(), localFetch: withoutOllamaChat(localFetch), logsPath: ':memory:' });
  cleanup.push(temporary.cleanup, app.close);
  const call = (path: string, method = 'GET', body?: unknown) => dispatch(app.routes, new Request(`http://lumen.test${path}`, {
    method, headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
  const configure = (provider = 'ollama', model = 'tiny-embed') => call('/api/settings', 'PUT', {
    values: { 'embeddings.provider': provider, 'embeddings.model': model, 'logs.verbose': true },
  });
  const index = (collectionId?: string) => call('/api/embeddings/index', 'POST', collectionId ? { collectionId } : {});
  const status = () => call('/api/embeddings/status');
  const notes = (...titles: string[]) => app.store.createRecords(NOTE, titles.map((title) => ({ title })));
  const related = (id: string, limit = 8) => call(`/api/records/${id}/related?limit=${limit}`);
  return { ...app, call, configure, index, status, notes, related };
}


describe('local embeddings', () => {
  test('new installs require consent for the built-in default and preserve explicit Off', async () => {
    const app = open(async () => { throw new Error('unexpected fetch'); });
    expect(await app.status()).toEqual({
      provider: 'builtin', model: 'embeddinggemma-2-q8_0', state: 'unavailable',
      ready: 0, total: 0, reason: 'embeddings_download_required',
    });
    await expect(app.index()).rejects.toMatchObject({ code: 'embeddings_download_required' });
    await expect(app.call('/api/local-ai/builtin', 'POST', {})).rejects.toMatchObject({ code: 'local_consent_required' });
    await app.configure('off', '');
    await expect(app.index()).rejects.toMatchObject({ status: 400, code: 'embeddings_off' });
    await expect(app.configure('openai')).rejects.toMatchObject({ code: 'invalid_setting' });
    await expect(app.call('/api/settings', 'PUT', { values: { 'embeddings.model': null } })).rejects.toMatchObject({ code: 'invalid_setting' });
    await app.configure('lmstudio', '');
    expect(await app.status()).toMatchObject({ state: 'unavailable', reason: 'embeddings_model_required' });
  });

  test('hashes canonical text, stores Float32 BLOBs, and reindexes changed records only', async () => {
    const requests: { url: string; input: string[]; model: string; options?: object }[] = [];
    const app = open(async (url, init) => {
      const body = JSON.parse(String(init?.body)) as { model: string; input: string[]; options?: object };
      requests.push({ url: String(url), ...body });
      expect(init?.redirect).toBe('error');
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return Response.json({ embeddings: body.input.map(() => [1, 0.5]) });
    });
    await app.configure();
    app.store.setSetting('local.ollama.baseURL', 'http://127.0.0.1:32512/prefix/v1');
    const [first, second] = app.notes('Star Atlas', 'Ocean Atlas');
    const collection = app.store.getCollection(NOTE);
    const expected = embeddingText(collection.name, collection.fields, first!.data);
    expect(await app.index(NOTE)).toEqual({ indexed: 2, skipped: 0, total: 2 });
    expect(requests).toEqual([{
      url: 'http://127.0.0.1:32512/prefix/api/embed', model: 'tiny-embed',
      input: [expected, embeddingText(collection.name, collection.fields, second!.data)],
      // Ollama's own default for the context can take gigabytes.
      options: { num_ctx: 8_192 },
    }]);
    const row = app.db.query('SELECT hash, vector FROM embeddings WHERE record_id = ? AND model = ?')
      .get(first!.id, 'tiny-embed') as { hash: string; vector: Uint8Array };
    expect(row.hash).toBe(createHash('sha256').update(expected).digest('hex'));
    expect([...new Float32Array(Uint8Array.from(row.vector).buffer)]).toEqual([1, 0.5]);
    expect(await app.status()).toMatchObject({ state: 'ready', ready: 2, total: 2 });
    app.store.updateRecord(first!.id, first!.data);
    expect(await app.index(NOTE)).toEqual({ indexed: 0, skipped: 2, total: 2 });
    expect(requests).toHaveLength(1);
    app.store.updateRecord(first!.id, { title: 'New Atlas' });
    expect(requests).toHaveLength(1);
    expect(await app.status()).toMatchObject({ ready: 1, total: 2 });
    expect(await app.related(first!.id)).toMatchObject({ embeddings: 'stale' });
    expect(await app.index(NOTE)).toEqual({ indexed: 1, skipped: 1, total: 2 });
    app.store.renameCollection(NOTE, 'New notes');
    expect(await app.index(NOTE)).toEqual({ indexed: 2, skipped: 0, total: 2 });
    app.store.deleteRecord(first!.id);
    expect(app.db.query('SELECT 1 FROM embeddings WHERE record_id = ?').get(first!.id)).toBeNull();
    expect(await app.status()).toMatchObject({ ready: 1, total: 1 });
    const logs = app.logger.list({ source: 'ai' }).entries;
    expect(logs.filter((row) => row.event === 'embed')).toHaveLength(3);
    expect(logs.filter((row) => row.event === 'cache_hit').map((row) => row.data)).toMatchObject([
      { count: 1 }, { count: 2 },
    ]);
    expect(logs[0]).toMatchObject({ event: 'embed', data: { provider: 'ollama', count: 2, model: 'tiny-embed' } });
    expect(JSON.stringify(logs)).not.toContain('Atlas');
  });

  test('links lead, cosine spans collections, and lexical fallback excludes duplicates and self', async () => {
    const app = open(async (_url, init) => {
      const { input } = JSON.parse(String(init?.body)) as { input: string[] };
      return Response.json({ embeddings: input.map((text) => text.includes('Garden') ? [0, 1] : [1, 0]) });
    });
    await app.configure('off', '');
    const [source, linked, lexical] = app.notes('Space source', 'Space linked', 'Space source lexical');
    app.store.updateRecord(source!.id, { ...source!.data, body: '[[Space linked]]', tags: 'astronomy' });
    const collection = app.store.createCollection({ name: 'Another', fields: [{ key: 'name', label: 'Name', type: 'text' }] });
    const [near, far] = app.store.createRecords(collection.id, [{ name: 'Nebula' }, { name: 'Garden' }]);
    const row = (id: string, via: string) => ({ record: { id }, via });
    expect(await app.related(source!.id, 2)).toMatchObject({
      embeddings: 'off', related: [row(linked!.id, 'link'), row(lexical!.id, 'text')],
    });
    await app.configure();
    await app.index();
    const related = await app.related(source!.id, 100);
    expect(related).toMatchObject({ embeddings: 'ready' });
    const rows = (related as { related: { record: { id: string }; via: string }[] }).related;
    expect(rows[0]).toMatchObject({ ...row(linked!.id, 'link'), score: 1 });
    expect(rows.find(({ record }) => record.id === near!.id)).toMatchObject({ ...row(near!.id, 'embedding'), score: expect.closeTo(1) });
    expect(rows.find(({ record }) => record.id === far!.id)).toBeUndefined();
    expect(rows.filter(({ record }) => record.id === linked!.id)).toHaveLength(1);
    expect(rows.find(({ record }) => record.id === source!.id)).toBeUndefined();
  });

  test('records of one collection are not alike just because their texts have the same shape', async () => {
    // As the real model scores them: 0.90 in one collection, 0.82 for the same subject elsewhere and 0.72 for another.
    const about = (text: string): number[] => {
      const shape = text.startsWith('["Contacts') ? [8, 4, 0] : [8, 0, 4];
      return [...shape, /potter/i.test(text) ? 3 : 0, /canal/i.test(text) ? 3 : 0, /Tobias/.test(text) ? 3 : 0];
    };
    const app = open(async (_url, init) => Response.json({ embeddings: (JSON.parse(String(init?.body)) as { input: string[] }).input.map(about) }));
    await app.configure();
    const [potter, rider, bare] = app.store.createRecords('default-contacts', [{ name: 'Orla', note: 'Potter' }, { name: 'Rufus', note: 'Canal rides' }, { name: 'Tobias', birthday: '--12-27' }]);
    const [clay, route] = app.notes('Pottery plan', 'Canal route');
    await app.index();
    const ids = async (id: string) => ((await app.related(id)) as { related: { record: { id: string }; via: string }[] }).related.map(({ record, via }) => [record.id, via]);
    expect(await ids(potter!.id)).toEqual([[clay!.id, 'embedding']]);
    expect(await ids(route!.id)).toEqual([[rider!.id, 'embedding']]);
    expect(await ids(bare!.id)).toEqual([]);
  });

  test('without a model, only records that share telling words are offered, and stored codes are not words', async () => {
    const app = open(async () => { throw new Error('unexpected fetch'); });
    await app.configure('off', '');
    const add = (collection: string, ...rows: RecordData[]) => app.store.createRecords(collection, rows);
    const repeat = 'DTSTART:20270104\nRRULE:FREQ=WEEKLY';
    const [mai, noor] = add('default-contacts', { name: 'Mai Lindqvist', birthday: '--12-27' }, { name: 'Noor Haddad', birthday: '--12-27' });
    const [walk, swim] = add('default-events', { title: 'Morning walk', start_date: '2027-01-04', end_date: '2027-01-04', repeat },
      { title: 'Swimming lesson', start_date: '2027-01-04', end_date: '2027-01-04', repeat });
    const [boat, paint] = add('default-tasks', { title: 'Repair the wooden boat' }, { title: 'Buy varnish for the wooden boat' });
    add('default-notes', { title: 'Tax papers' }, { title: 'Holiday ideas' });
    const names = async (id: string) => ((await app.related(id)) as { related: { record: { id: string } }[] }).related.map(({ record }) => record.id);
    for (const alone of [mai, noor, walk, swim]) expect(await names(alone!.id)).toEqual([]);
    expect(await names(boat!.id)).toEqual([paint!.id]);
  });

  test('LM Studio preserves input order, checks endpoint identity, and never exposes a provider error body', async () => {
    let response = Response.json({ data: [{ index: 1, embedding: [0, 1] }, { index: 0, embedding: [1, 0] }] });
    const calls: string[] = [];
    const app = open(async (url) => { calls.push(String(url)); return response; });
    app.store.setSetting('local.lmstudio.baseURL', 'http://127.0.0.1:32513/v1');
    await app.configure('lmstudio');
    const [first] = app.notes('First', 'Second');
    await app.index();
    expect(calls).toEqual(['http://127.0.0.1:32513/v1/embeddings']);
    const row = app.db.query('SELECT vector FROM embeddings WHERE record_id = ?').get(first!.id) as { vector: Uint8Array };
    expect([...new Float32Array(Uint8Array.from(row.vector).buffer)]).toEqual([1, 0]);
    app.store.setSetting('local.lmstudio.baseURL', 'http://127.0.0.1:32514');
    expect(await app.status()).toMatchObject({ ready: 0 });
    response = new Response('Private reply content', { status: 502 });
    await expect(app.index()).rejects.toMatchObject({ code: 'embeddings_unavailable' });
    expect(calls.at(-1)).toBe('http://127.0.0.1:32514/v1/embeddings');
    expect(await app.status()).toMatchObject({ state: 'unavailable', reason: 'embeddings_unavailable' });
    expect(JSON.stringify(app.logger.list())).not.toContain('Private reply content');
  });

  test('serializes indexing and never commits a result for an edited or removed record', async () => {
    const wait = Promise.withResolvers<Response>();
    const app = open(async () => wait.promise);
    await app.configure();
    const [edited, deleted] = app.notes('Edit me', 'Delete me');
    const index = app.index();
    await new Promise((done) => setTimeout(done, 0));
    expect(await app.status()).toMatchObject({ state: 'indexing' });
    await expect(app.index()).rejects.toMatchObject({ status: 409, code: 'embeddings_busy' });
    app.store.updateRecord(edited!.id, { title: 'Edited' });
    app.store.deleteRecord(deleted!.id);
    wait.resolve(Response.json({ embeddings: [[1, 0], [1, 0]] }));
    expect(await index).toEqual({ indexed: 0, skipped: 2, total: 2 });
    expect(await app.status()).toMatchObject({ ready: 0, total: 1 });
  });

  test('aborts a hanging response body and releases the indexing slot', async () => {
    const fetched = Promise.withResolvers<void>();
    const cancelled = Promise.withResolvers<void>();
    let calls = 0;
    const app = open(async () => {
      if (++calls > 1) return Response.json({ embeddings: [[1]] });
      return new Response(new ReadableStream({
        pull() { fetched.resolve(); },
        cancel() { cancelled.resolve(); },
      }));
    });
    await app.configure();
    app.notes('Example');
    const controller = new AbortController();
    const running = dispatch(app.routes, new Request('http://lumen.test/api/embeddings/index', {
      method: 'POST', signal: controller.signal,
    }));
    await fetched.promise;
    controller.abort();
    await expect(running).rejects.toMatchObject({ code: 'embeddings_timeout', status: 504 });
    await cancelled.promise;
    expect(await app.index()).toEqual({ indexed: 1, skipped: 0, total: 1 });
  }, 2_000);

  test('bounds batches and advances past the first 2,000 records', async () => {
    let called = 0;
    const app = open(async (_url, init) => {
      const { input } = JSON.parse(String(init?.body)) as { input: string[] };
      expect(input.length).toBeLessThanOrEqual(16);
      called += input.length;
      return Response.json({ embeddings: input.map(() => [1]) });
    });
    await app.configure();
    app.notes(...Array.from({ length: 2_003 }, (_, i) => `Record ${i}`));
    expect(await app.index()).toEqual({ indexed: 2_000, skipped: 0, total: 2_003 });
    expect(called).toBe(2_000);
    expect(await app.index()).toEqual({ indexed: 3, skipped: 1_997, total: 2_003 });
    expect(called).toBe(2_003);
  });
});

test('Ask ranks matching embeddings, follows one hop, and returns sources in citation order', async () => {
  let message = '';
  let answer = '';
  let questionCalls = 0;
  let fail = false;
  const app = open(async (url, init) => {
    if (String(url).endsWith('/api/embed')) {
      const { input } = JSON.parse(String(init?.body)) as { input: string[] };
      if (input[0] === 'What is the galaxy?') {
        questionCalls += 1;
        if (fail) return new Response('private failure', { status: 503 });
      }
      return Response.json({ embeddings: input.map((item) => item.includes('galaxy') ? [1, 0] : [0, 1]) });
    }
    expect(String(url)).toEndWith('/v1/chat/completions');
    message = JSON.parse(String(init?.body)).messages.at(-1).content;
    return chatSse([answer]);
  });
  const team = app.store.createCollection({ name: 'Team', fields: [{ key: 'name', label: 'Name', type: 'text' }] });
  const [person] = app.store.createRecords(team.id, [{ name: 'Elena' }]);
  const [source] = app.store.createRecords(NOTE, [{ title: 'galaxy', body: '[[Elena]]' }]);
  const [newest] = app.notes('Latest record');
  await app.configure();
  await app.index(NOTE);
  const ask = (recordIds?: string[], expandLinks?: boolean) => app.generation.ask({
    collectionId: NOTE, provider: 'ollama', model: 'ask-model', question: 'What is the galaxy?', recordIds, expandLinks,
  });
  answer = 'Elena [3], then the galaxy [1]. Again [3]. Bad [99].';
  expect(await ask(undefined, true)).toEqual({
    answer: 'Elena [1], then the galaxy [2]. Again [1]. Bad.',
    citations: [person!.id, source!.id],
    sources: [
      { id: person!.id, collectionId: team.id, title: 'Elena', linked: true },
      { id: source!.id, collectionId: NOTE, title: 'galaxy', linked: false },
    ],
  });
  expect(message).toMatch(/\[1\] \(added \w+, \d+ \w+ \d{4}\) \{"title":"galaxy"/);
  expect(message).toMatch(/\[3\] \(linked from \[1\], collection "Team"\) \(added \w+, \d+ \w+ \d{4}\) \{"name":"Elena"\}/);
  // By itself a question about one dataset stays in it.
  answer = 'Galaxy [1]';
  expect(await ask()).toMatchObject({ citations: [source!.id] });
  expect(message).not.toMatch(/Elena|Team/);
  // Chosen records are the only ones sent, each once.
  answer = 'Galaxy [1], Elena [2]';
  expect(await ask([source!.id, source!.id])).toMatchObject({ citations: [source!.id] });
  expect(message).not.toContain('linked from');
  expect(questionCalls).toBe(2);
  fail = true;
  // Without vectors the record that matches the words still comes before the newest one.
  answer = 'Match [1], newest [2]';
  expect(await ask()).toMatchObject({ citations: [source!.id, newest!.id] });
  expect(app.logger.list({ source: 'ai', level: 'warn' }).entries).toEqual(expect.arrayContaining([
    expect.objectContaining({ event: 'ask', data: expect.objectContaining({ errorCode: 'embeddings_unavailable' }) }),
  ]));
  expect(JSON.stringify(app.logger.list())).not.toContain('What is the galaxy?');
});

test('Ask still finds a record by its words while its collection is only partly indexed, and says how much was ready', async () => {
  let message = '';
  const app = open(async (url, init) => {
    const body = JSON.parse(String(init?.body));
    if (String(url).endsWith('/api/embed')) return Response.json({ embeddings: body.input.map(() => [1, 0]) });
    message = body.messages.at(-1).content;
    return chatSse(['Found [1]']);
  });
  await app.configure();
  app.notes('Garden', 'Kitchen');
  await app.index(NOTE);
  app.notes('Ferry timetable');
  const trace = trackActivity('standard', () => {});
  await app.generation.ask({ collectionId: NOTE, provider: 'ollama', model: 'ask-model', question: 'Where is the ferry timetable?', trace });
  expect(message).toContain('Ferry timetable');
  expect(trace.activity.search).toEqual({ used: 'meaning', ready: 2, total: 3 });
});

test('Ask caps linked context by both record count and character count', () => {
  const app = open(async () => { throw new Error('unexpected fetch'); });
  const [source] = app.notes('Base');
  const linked = app.store.createRecords(NOTE,
    Array.from({ length: 201 }, (_, i) => ({ title: `Link ${i}`, body: '[[Base]]' })));
  const byCount = askContext(app.store, [source!], NOTE);
  expect(byCount.numbered).toHaveLength(ASK.records);
  expect(byCount.numbered[0]).toMatchObject({ id: source!.id, linked: false });
  expect(byCount.numbered.slice(1).every(({ linked }) => linked)).toBe(true);

  for (const record of linked) app.store.updateRecord(record.id, { ...record.data, body: '[[Base]]' + 'a'.repeat(19_000) });
  const byChars = askContext(app.store, [source!], NOTE);
  expect(byChars.lines.join('\n').length).toBeLessThanOrEqual(ASK.chars);
  expect(byChars.numbered).toHaveLength(3);
});

test('changing Ask retrieval preserves scope, evidence references and local-only search', async () => {
  let message = '';
  const app = open(async (url, init) => {
    expect(String(url)).toEndWith('/v1/chat/completions');
    message = JSON.parse(String(init?.body)).messages.at(-1).content;
    return chatSse(['Found [1]']);
  });
  const [target] = app.notes('Nebula transit handbook');
  const [other] = app.notes('Nebula restricted example');
  const select = (method: string) => app.call('/api/settings', 'PUT', { values: { 'retrieval.method': method } });
  const ask = (question: string) => app.generation.ask({
    collectionId: NOTE, recordIds: [target!.id], provider: 'ollama', model: 'ask-model', question,
  });
  await expect(select('unrecognized')).rejects.toMatchObject({ code: 'invalid_setting' });
  for (const method of ['outline', 'lexical', 'hybrid']) {
    await select(method);
    const result = await ask('Nebula');
    expect(result.citations).toEqual([target!.id]);
    expect(result.sources[0]?.passage?.updatedAt).toBe(target!.updatedAt);
    expect(result.sources[0]).not.toHaveProperty('excerpt');
    expect(message).toContain('Nebula transit handbook');
    expect(message).not.toContain(String(other!.data.title));
    const summary = await ask('Summarize these');
    expect(summary.citations).toEqual([target!.id]);
    expect(summary.sources[0]).not.toHaveProperty('passage');
    expect(message).toContain('Nebula transit handbook');
    expect(message).not.toContain(String(other!.data.title));
    await app.generation.ask({
      collectionId: NOTE, recordIds: [target!.id, other!.id], provider: 'ollama', model: 'ask-model', question: 'Compare transit',
    });
    expect(message).toContain('Nebula transit handbook');
    expect(message).toContain('Nebula restricted example');
  }
  await select('classic');
  expect((await ask('Nebula')).sources[0]).not.toHaveProperty('passage');
});
