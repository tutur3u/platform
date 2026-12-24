import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { pictureReader } from '../src/data/picture-words';
import { LumenError } from '../src/errors';
import { importOutcome } from '../src/mind/import-outcome';
import type { DataQuestion } from '../src/questions/types';
import { dispatch } from '../src/server/router';
import { browserPage, eventually, rest } from './browser-page';
import { memoryKeychain, temporaryHome } from './helpers';

let data: ReturnType<typeof temporaryHome>;
let files: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let close = async () => {};
beforeEach(() => { [data, files] = [temporaryHome(), temporaryHome()]; app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' }); });
afterEach(async () => { await close(); app.close(); data.cleanup(); files.cleanup(); });
const page = browserPage(async (url, init) => {
  try { return Response.json(await dispatch(app.routes, new Request(new URL(url, 'http://localhost'), init))); }
  catch (error) { return Response.json({ error: error instanceof LumenError ? error.code : 'internal_error' }, { status: error instanceof LumenError ? error.status : 500 }); }
});
afterAll(() => close());

async function connect(name: string, all: Record<string, string>) {
  const root = join(realpathSync(files.home), name);
  mkdirSync(root);
  for (const [path, text] of Object.entries(all)) writeFileSync(join(root, path), text);
  const { added } = await dispatch(app.routes, new Request('http://localhost/api/mind/sources', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paths: [root] }) })) as { added: string[] };
  await app.mind.sources.scan(new AbortController().signal, () => {});
  return added[0]!;
}
const outcomeOf = (id: string, questions?: DataQuestion[]) => importOutcome(app.store, app.mind.sources, app.mind.review, id, questions && { about: () => questions });
const question = (id: string): DataQuestion => ({ id, text: id, from: [], files: true, names: [] });

test('the outcome counts records by dataset, names what was not read by what it is, and brings the first few questions', async () => {
  const id = await connect('Mill', { 'a.md': 'The mill grinds.', 'b.md': 'The miller sleeps.', 'c.png': 'x', 'd.jpg': 'y', 'e.mp3': 'z' });
  const other = await connect('Port', { 'f.md': 'The port opens.' });
  const [[record]] = app.store.db.query('SELECT record_id FROM mind_files WHERE source_id = ? AND record_id IS NOT NULL ORDER BY path').values(id) as [[string]];
  const { types, notRead, questions } = outcomeOf(id, ['one', 'two', 'three', 'four'].map(question));
  expect(types.map(({ n }) => n)).toEqual([2]);
  // Where something reads pictures, they only wait for the switch of the folder, and their reason says so.
  expect(notRead.map(({ reason, what, n }) => [what ?? reason, n]).sort()).toEqual([[pictureReader() ? 'data_pictures_off' : 'image', 2], ['media', 1]]);
  expect(questions.map((item) => item.id)).toEqual(['one', 'two', 'three']);
  expect(outcomeOf(other)).toMatchObject({ types: [{ n: 1 }], notRead: [], questions: [] });
  // A record that is gone is in no dataset.
  app.store.db.query('UPDATE records SET deleted = 1 WHERE id = ?').run(record);
  expect(outcomeOf(id).types.map(({ n }) => n)).toEqual([1]);
});

async function draw(id: string, language: 'en' | 'vi') {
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
  await eventually(() => Boolean(element.querySelector('[data-story=ask]')));
  return element.querySelector('[data-import-now]')!;
}

test('once it is over the page tells it once: no number of files is said twice', async () => {
  const id = await connect('Mill', { ...Object.fromEntries(Array.from({ length: 7 }, (_, at) => [`note-${at}.md`, `The mill grinds load ${'abcdefg'[at]}.`])), 'c.png': 'x', 'd.png': 'y' });
  const now = await draw(id, 'en');
  expect(now.querySelector('p')!.textContent).toBe('Lumen read 7 of 9 files.');
  expect(now.querySelector('[data-story=later]')!.textContent).toContain(pictureReader() ? '2 more could not be read. The reasons are below.' : '2 more hold something Lumen cannot read in folders yet: 2 pictures.');
  expect([...now.querySelectorAll('li[data-story]')].map((item) => [item.getAttribute('data-story'), item.querySelector('h3')!.textContent])).toEqual([
    ['found', 'Each file became one record'], ['linked', 'No connections yet'], ['ask', 'Ask about them']]);
  // Spoken text says the sentence again for those who only hear it.
  now.querySelector('[role=status]')!.remove();
  expect(now.querySelectorAll('[data-step]')).toHaveLength(0);
  expect(now.querySelector('[data-story=found]')!.textContent).not.toMatch(/\d/);
  expect(now.querySelector('[data-story=linked]')!.textContent).not.toMatch(/\d/);

  expect((await draw(id, 'vi')).querySelector('p')!.textContent).toBe('Lumen đã đọc 7 trên 9 tệp.');
});
