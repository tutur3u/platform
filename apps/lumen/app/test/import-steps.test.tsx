import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { LumenError } from '../src/errors';
import type { TextInput } from '../src/generate/types';
import { noteStep, type StepRequest } from '../src/mind/step-log';
import type { SourceSteps } from '../src/mind/step-tasks';
import { dispatch } from '../src/server/router';
import { browserPage, eventually, rest } from './browser-page';
import { memoryKeychain, temporaryHome } from './helpers';

let data: ReturnType<typeof temporaryHome>;
let files: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let close = async () => {};
/** What the pretend model for text answers, or the error it ends with. */
let answer: () => string;

beforeEach(() => {
  [data, files] = [temporaryHome(), temporaryHome()];
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: async (url, init) => {
    if (String(url).endsWith('/api/show')) return Response.json({ capabilities: ['embedding'] });
    const { input } = JSON.parse(String(init?.body)) as { input: string[] };
    return Response.json({ embeddings: input.map((text) => [text.length % 7 + 1, 1]) });
  } });
  answer = () => '{"suggestions": []}';
  const { generators } = app.generation as unknown as { generators: Map<string, unknown> };
  generators.set('google', { id: 'google', label: 'Google Gemini', defaultModel: 'gemini-test', local: false, ready: async () => true, generate: async () => [],
    prepareText: async () => async (input: TextInput) => { input.still?.(); const text = answer(); input.onUsage?.({ inputTokens: 100, outputTokens: 10 }); return text; } });
  app.store.setSetting('default.ask.provider', 'google');
  app.store.setSetting('default.ask.model', 'gemini-test');
});
afterEach(async () => { await close(); app.close(); data.cleanup(); files.cleanup(); });

const call = <T,>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const steps = (id: string) => call<SourceSteps>('GET', `/api/mind/sources/${id}/steps`);
const saved = (id: string) => app.store.getSetting(`mind.steps.${id}`);

/** A folder with these notes, read to its end. */
async function connect(name: string, notes: string[]) {
  const root = join(realpathSync(files.home), name);
  mkdirSync(root);
  notes.forEach((text, at) => writeFileSync(join(root, `${name}-${at}.md`), text));
  const { added } = await call<{ added: string[] }>('POST', '/api/mind/sources', { paths: [root] });
  await app.mind.sources.scan(new AbortController().signal, () => {});
  const id = added[0]!;
  const records = (app.store.db.query('SELECT record_id AS id FROM mind_files WHERE source_id = ? ORDER BY path').all(id) as { id: string }[]).map((row) => row.id);
  expect(records).toHaveLength(notes.length);
  return { id, records };
}
const request = (part: Partial<StepRequest>): StepRequest => ({ task: 'links', provider: 'google', model: 'gemini-test', place: 'cloud', records: [], ms: 1_000, costUsd: 0.002, failed: false, ...part });

test('a request counts for each source it had records of, and one with records from elsewhere says so', async () => {
  const mill = await connect('Mill', ['The mill turns.', 'The mill rests.']);
  const port = await connect('Port', ['The port opens.']);
  expect(await steps(mill.id)).toEqual({ recorded: true, since: null, steps: [] });

  noteStep(app.store, request({ records: mill.records }));
  noteStep(app.store, request({ records: [mill.records[0]!, port.records[0]!], ms: 500, costUsd: null, failed: true }));
  noteStep(app.store, request({ records: mill.records, model: 'small:4b', provider: 'ollama', place: 'device', costUsd: 0 }));
  noteStep(app.store, request({ records: ['of-no-source'] }));

  const counted = (await steps(mill.id)).steps;
  expect(counted).toHaveLength(2);
  expect(counted.find(({ model }) => model === 'gemini-test')).toEqual({ task: 'links', provider: 'google', model: 'gemini-test', place: 'cloud',
    counts: { requests: 2, failed: 1, mixed: 1, ms: 1_500, costUsd: 0.002, unpriced: 1 } });
  expect(counted.find(({ model }) => model === 'small:4b')).toMatchObject({ place: 'device', counts: { requests: 1, costUsd: 0, unpriced: 0 } });
  expect((await steps(port.id)).steps).toMatchObject([{ counts: { requests: 1, mixed: 1 } }]);
  // Neither a word nor an id of a record is kept.
  for (const text of [...mill.records, ...port.records, 'mill turns']) expect(saved(mill.id)).not.toContain(text);
});

test('what is counted goes with its source, and a request that ends later brings nothing back', async () => {
  const { id, records } = await connect('Mill', ['The mill turns.']);
  noteStep(app.store, request({ records }));
  expect(saved(id)).not.toBeNull();
  app.mind.sources.remove(id);
  expect(saved(id)).toBeNull();
  noteStep(app.store, request({ records }));
  expect(saved(id)).toBeNull();
});

test('requests of the app are counted with the model that ran, whatever is chosen afterwards', async () => {
  const { id } = await connect('Mill', ['The mill turns at night in winter.', 'The mill rests in winter at night.']);
  await call('PUT', '/api/settings', { values: { 'embeddings.provider': 'ollama', 'embeddings.model': 'tiny-embed' } });
  await call('POST', '/api/embeddings/index', {});
  app.mind.finder.start({ provider: 'google', model: 'gemini-test' });
  await app.mind.finder.finished();
  expect(app.mind.finder.last).toMatchObject({ outcome: 'done' });

  const before = await steps(id);
  expect(before.steps).toMatchObject([
    { task: 'links', provider: 'google', model: 'gemini-test', place: 'cloud', counts: { failed: 0 } },
    { task: 'index', provider: 'ollama', model: 'tiny-embed', place: 'device', counts: { failed: 0, costUsd: 0, unpriced: 0 } },
  ]);
  // The same requests as in Usage.
  const used = app.store.db.query('SELECT operation, count(*) AS n FROM ai_usage GROUP BY operation ORDER BY operation').all();
  expect(used).toEqual([{ operation: 'embed', n: before.steps[1]!.counts!.requests }, { operation: 'process', n: before.steps[0]!.counts!.requests }]);

  app.store.setSetting('default.ask.model', 'gemini-other');
  app.store.setSetting('embeddings.provider', 'off');
  expect(await steps(id)).toEqual(before);
});

test('a request that failed counts as well, and one that never left does not', async () => {
  const { id } = await connect('Mill', ['The mill turns at night.', 'The mill rests at night.']);
  answer = () => { throw new LumenError('provider_auth', 401); };
  app.mind.finder.start({ provider: 'google', model: 'gemini-test' });
  await app.mind.finder.finished();
  // The service refused it, so it cost nothing.
  expect((await steps(id)).steps).toMatchObject([{ counts: { requests: 1, failed: 1, costUsd: 0, unpriced: 0 } }]);
  answer = () => { throw new LumenError('suggest_model_changed', 409); };
  app.mind.finder.start({ provider: 'google', model: 'gemini-test' });
  await app.mind.finder.finished();
  expect((await steps(id)).steps).toMatchObject([{ counts: { requests: 1 } }]);
});

test('a request shows at every folder whose records were in it, also where they only went along', async () => {
  const counts = async (id: string, task: string) => (await steps(id)).steps.find((step) => step.task === task)?.counts;
  const signal = new AbortController().signal;
  const mill = await connect('Mill', ['The mill wheel at Kestrel river turns the old grain stones for Ines Vale.', 'Ines Vale repairs the mill wheel at Kestrel river before winter.']);
  const links = async () => { answer = () => '{"suggestions": []}'; app.mind.finder.start({ provider: 'google', model: 'gemini-test' }); await app.mind.finder.finished(); };
  const summary = async () => { answer = () => '{"over": [], "summary": "The wheel needs a repair.", "points": [{"topic": "Wheel", "text": "It is repaired before winter.", "n": 1}], "questions": [], "steps": []}'; await app.mind.understanding.run('google', 'gemini-test', 'en', signal, true); };
  await links();
  await summary();
  expect([await counts(mill.id, 'links'), await counts(mill.id, 'brief')]).toMatchObject([{ requests: 1, mixed: 0 }, { requests: 1, mixed: 0 }]);
  await call('POST', `/api/records/${mill.records[0]}/facts`, { label: 'Owner', value: 'Ines Vale' });
  await Bun.sleep(3);

  const port = await connect('Port', ['Ines Vale brings grain from the mill wheel at Kestrel river to the port. Mill-0 has a new owner, Otis Fenn.']);
  await links();
  await summary();
  answer = () => '{"items": []}';
  await app.mind.facts.run('google', 'gemini-test', signal, true);
  for (const task of ['links', 'brief', 'facts']) {
    expect({ task, ...await counts(port.id, task) }).toMatchObject({ task, requests: 1, mixed: 1 });
    expect({ task, ...await counts(mill.id, task) }).toMatchObject({ task, requests: task === 'facts' ? 1 : 2, mixed: 1 });
  }
});

test('an answer stays when its request cannot be counted, and only the code of the error is logged', async () => {
  const { id, records } = await connect('Quillwort', ['The mill turns.']);
  app.store.db.run("CREATE TRIGGER full BEFORE INSERT ON meta WHEN NEW.key GLOB 'setting.mind.steps.*' BEGIN SELECT RAISE(ABORT, 'full: Quillwort'); END");
  answer = () => 'The answer.';
  const reply = await app.generation.workspaceText({ provider: 'google', model: 'gemini-test', operation: 'process', system: 'S', prompt: 'P', step: { task: 'links', records } });
  expect(reply.text).toBe('The answer.');
  await call('PUT', '/api/settings', { values: { 'embeddings.provider': 'ollama', 'embeddings.model': 'tiny-embed' } });
  await call('POST', '/api/embeddings/index', {});
  expect(app.store.db.query('SELECT count(*) AS n FROM embeddings WHERE record_id = ?').get(records[0]!)).toEqual({ n: 1 });

  expect((await steps(id)).steps).toEqual([]);
  // Usage has both all the same.
  expect(app.store.db.query('SELECT count(*) AS n FROM ai_usage').get()).toEqual({ n: 2 });
  const told = app.logger.list({ source: 'ai', level: 'warn' }).entries.filter(({ event }) => event === 'step_not_counted');
  expect(told.map(({ data }) => data)).toEqual([{ task: 'index', errorCode: 'SQLITE_CONSTRAINT_TRIGGER' }, { task: 'links', errorCode: 'SQLITE_CONSTRAINT_TRIGGER' }]);
  expect(JSON.stringify(told)).not.toContain('Quillwort');
});

test('for a source from before the counting only what is known is said', async () => {
  const { id, records } = await connect('Mill', ['The mill turns.']);
  await call('PUT', '/api/settings', { values: { 'embeddings.provider': 'ollama', 'embeddings.model': 'tiny-embed' } });
  await call('POST', '/api/embeddings/index', {});
  app.store.setSetting(`mind.steps.${id}`, null);
  // Each vector was always kept with its model and address, but never with its requests.
  const index = { task: 'index', provider: 'ollama', model: 'tiny-embed', place: 'device', counts: null } as const;
  expect(await steps(id)).toEqual({ recorded: false, since: null, steps: [index] });

  noteStep(app.store, request({ records }), undefined, Date.now() + 5_000);
  const later = await steps(id);
  expect(later).toMatchObject({ recorded: false, steps: [{ task: 'links', counts: { requests: 1 } }, index] });
  expect(later.since).toBeGreaterThan(Date.now());
  app.store.setSetting(`mind.steps.${id}`, '{"from": "damaged"');
  expect(await steps(id)).toEqual({ recorded: false, since: null, steps: [index] });
});

const page = browserPage(async (url, init) => {
  try { return Response.json(await dispatch(app.routes, new Request(new URL(url, 'http://localhost'), init))); }
  catch (error) { return Response.json({ error: error instanceof LumenError ? error.code : 'internal_error' }, { status: error instanceof LumenError ? error.status : 500 }); }
});
afterAll(() => close());

/** The card with every step, and the lines under the way of the files. */
async function show(id: string, language: 'en' | 'vi', title: string) {
  await close();
  const [{ createRoot }, query, router, { ImportPage }, { I18nProvider }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/routes/explorer/import-page'), import('../src/ui/i18n'),
  ]);
  Object.defineProperty(navigator, 'language', { value: language, configurable: true });
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: () => <ImportPage id={id} search={{}} /> }), history: router.createMemoryHistory() });
  const element = page.document.body.appendChild(page.document.createElement('div')) as unknown as HTMLElement;
  const drawn = createRoot(element);
  drawn.render(<I18nProvider><query.QueryClientProvider client={client}><router.RouterProvider router={routes as never} /></query.QueryClientProvider></I18nProvider>);
  close = async () => { close = async () => {}; drawn.unmount(); await rest(); client.clear(); element.remove(); };
  const card = () => [...element.querySelectorAll('section')].find((item) => item.querySelector('h3')?.textContent === title);
  await eventually(() => Boolean(card()));
  const rows = Object.fromEntries([...card()!.querySelectorAll('dl > div')].map((row) => [row.querySelector('dt')!.textContent, [...row.querySelectorAll('dd p')].map((line) => line.textContent)]));
  const under = Object.fromEntries([...element.querySelectorAll('[data-step], [data-story]')].map((step) => [step.getAttribute('data-step') ?? step.getAttribute('data-story'), step.querySelector('[data-done-by]')?.textContent]));
  return { rows, under, text: card()!.textContent! };
}

test('the card is there before anything was read, so a model can be chosen before it begins', async () => {
  const root = join(realpathSync(files.home), 'Mill');
  mkdirSync(root);
  writeFileSync(join(root, 'wheel.md'), 'The wheel turns.');
  const { added } = await call<{ added: string[] }>('POST', '/api/mind/sources', { paths: [root] });
  const { rows } = await show(added[0]!, 'en', 'AI at each step');
  expect(rows['Reading files and making records']).toEqual(['This computer, without AI']);
  expect(rows['Suggesting connections']).toEqual(['No model yet']);
});

test('a program that reads pictures or sound is named with its files, and until then the page says they were not read', async () => {
  const { id } = await connect('Mill', ['The mill turns.']);
  writeFileSync(join(realpathSync(files.home), 'Mill', 'wheel.png'), 'x');
  await app.mind.sources.scan(new AbortController().signal, () => {});
  const name = 'Text from scans, pictures and sound';
  expect((await show(id, 'en', 'AI at each step')).rows[name]).toEqual(['Not read, so no model was used']);
  noteStep(app.store, request({ task: 'media', provider: 'program', model: 'Words in pictures', place: 'device', source: id, ms: 3_000, costUsd: 0 }));
  noteStep(app.store, request({ task: 'media', provider: 'program', model: 'Words in pictures', place: 'device', source: 'gone', ms: 3_000, costUsd: 0 }));
  expect((await show(id, 'en', 'AI at each step')).rows[name]).toEqual(['Read on this computer by Words in pictures', '1 file, 3 sec, no cost', '1 not read']);
});

test('the page names what did each step, in both languages', async () => {
  const { id, records } = await connect('Mill', ['The mill turns.', 'The mill rests.']);
  noteStep(app.store, request({ records, ms: 2_400 }));
  noteStep(app.store, request({ task: 'index', provider: 'ollama', model: 'tiny-embed', place: 'device', records, ms: 300, costUsd: 0 }));
  const en = await show(id, 'en', 'AI at each step');
  expect(en.rows['Reading files and making records']).toEqual(['This computer, without AI']);
  expect(en.rows['Suggesting connections']).toEqual(['Gemini Test, Google Gemini', '1 request, 2 sec, $0.002']);
  expect(en.rows['Search by meaning']).toEqual(['Tiny Embed, On this computer', '1 request, under a second, no cost']);
  expect(en.rows['Summary on Home']).toEqual(['No model yet']);
  expect(en.under).toEqual({ found: 'This computer, without AI', linked: 'Gemini Test', ask: 'Tiny Embed' });

  app.store.setSetting(`mind.steps.${id}`, null);
  const vi = await show(id, 'vi', 'AI ở từng bước');
  expect(vi.rows['Đọc tệp và tạo bản ghi']).toEqual(['Máy tính này, không dùng AI']);
  expect(vi.rows['Gợi ý liên kết']).toEqual(['Không được ghi lại']);
  expect(vi.under.ask).toBe('Không được ghi lại');
});
