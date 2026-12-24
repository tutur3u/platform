import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { LumenError } from '../src/errors';
import { dispatch } from '../src/server/router';
import { browserPage, eventually, rest } from './browser-page';
import { memoryKeychain, temporaryHome } from './helpers';

const data = temporaryHome();
const files = temporaryHome();
const root = realpathSync(files.home);
const keychain = memoryKeychain();
const open = () => openApp(data.home, { keychain, logsPath: ':memory:' });
let app: ReturnType<typeof openApp>;
let id = '';
const page = browserPage(async (url, init) => {
  try { return Response.json(await dispatch(app.routes, new Request(new URL(url, 'http://localhost'), init))); }
  catch (error) { return Response.json({ error: error instanceof LumenError ? error.code : 'internal_error' }, { status: error instanceof LumenError ? error.status : 500 }); }
});
let close = async () => {};

/** The page of the import, as Lumen answers now. */
async function show(language: 'en' | 'vi' = 'en') {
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
  const now = () => element.querySelector('[data-import-now]');
  await eventually(() => Boolean(now()));
  /** The card with the folders: its rows as they read, and how many of them have a bar. */
  const folders = (title: string) => {
    const card = [...element.querySelectorAll('section')].find((item) => item.querySelector('h3')?.textContent === title);
    return card && { text: card.textContent, rows: [...card.querySelectorAll('li')].map((item) => [...item.querySelectorAll('span span')].map((part) => part.textContent).join(': ')), bars: card.querySelectorAll('li svg').length };
  };
  return { element, folders, now: () => now()!, says: () => now()!.querySelector('p')!.textContent, bar: () => [...now()!.querySelectorAll('svg')].some((item) => item.getAttribute('viewBox') === '0 0 1000 10'),
    button: (name: string) => [...element.querySelectorAll('button')].find((item) => item.textContent === name) };
}
const scan = (stopAt?: number) => app.mind.sources.scan(new AbortController().signal, (_, done) => { if (done === stopAt) app.mind.sources.pause(id, true); });

beforeAll(async () => {
  app = open();
  // They are read in this order: two before the stop, and none in west.
  for (const folder of ['east', 'west']) mkdirSync(join(root, 'Mill', folder), { recursive: true });
  for (const name of ['a', 'east/b', 'east/c', 'east/d', 'west/e']) writeFileSync(join(root, 'Mill', `${name}.md`), `Note ${name} about the mill.`);
  await dispatch(app.routes, new Request('http://localhost/api/mind/sources', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paths: [join(root, 'Mill')] }) }));
  id = app.mind.sources.list()[0]!.id;
  await scan(1);
});
afterEach(() => close());
afterAll(() => { app.close(); data.cleanup(); files.cleanup(); });

test('while Autopilot is paused, the page says so and only its own button goes on', async () => {
  const stopped = await show();
  expect(stopped.says()).toBe('Stopped after 2 of 5 files. 2 records so far are kept.');
  expect(stopped.button('Continue')).toBeDefined();
  expect(stopped.bar()).toBe(true);
  expect(stopped.folders('By folder')).toMatchObject({ rows: ['east: 1 of 3', 'Not in a subfolder: 1 of 1', 'west: 1 waiting'], bars: 3 });
  expect(stopped.element.textContent).not.toContain('Autopilot is paused');

  app.mind.configure({ running: false });
  const paused = await show();
  await eventually(() => Boolean(paused.button('Resume Autopilot')));
  expect(paused.element.textContent).toContain('Autopilot is paused. Files still to read: 3.');
  expect(paused.button('Continue')).toBeUndefined();
  expect(app.mind.settings().running).toBe(false);
  app.mind.configure({ running: true });
});

test('after a restart nobody knows how many files are left, so the page names no total and draws no bar', async () => {
  app.close();
  app = open();
  const restarted = await show();
  expect(restarted.says()).toBe('Stopped after 2 files. 2 records so far are kept.');
  expect(restarted.bar()).toBe(false);
  expect(restarted.button('Continue')).toBeDefined();
  // The same for each folder: one that has files left must not look read, and west is not known at all.
  const parts = restarted.folders('By folder')!;
  expect(parts).toMatchObject({ rows: ['Not in a subfolder: 1 so far', 'east: 1 so far'], bars: 0 });
  expect(parts.text).toContain('How many files still wait is not known yet.');
  const vietnamese = await show('vi');
  expect(vietnamese.says()).toBe('Đã dừng sau 2 tệp. 2 bản ghi đã có vẫn được giữ.');
  expect(vietnamese.folders('Theo thư mục')).toMatchObject({ rows: ['Không nằm trong thư mục con: Đến giờ 1', 'east: Đến giờ 1'], bars: 0 });
  expect(vietnamese.folders('Theo thư mục')!.text).toContain('Chưa biết còn bao nhiêu tệp đang chờ.');
});

test('at the end it says that the files were read without AI, not that nothing will ever use it', async () => {
  app.mind.sources.pause(id, false);
  await scan();
  const over = await show();
  expect(over.now().getAttribute('data-import-now')).toBe('over');
  expect(over.now().textContent).toContain('The files were read on this computer, without AI and at no cost.');
  expect(over.bar()).toBe(true);
  expect(over.folders('By folder')).toMatchObject({ rows: ['east: 3 of 3', 'Not in a subfolder: 1 of 1', 'west: 1 of 1'], bars: 3 });
  // Read to its end, it stays complete after a restart too.
  app.close();
  app = open();
  const later = (await show()).folders('By folder')!;
  expect(later).toMatchObject({ rows: ['east: 3 of 3', 'Not in a subfolder: 1 of 1', 'west: 1 of 1'], bars: 3 });
  expect(later.text).not.toContain('not known yet');
  expect((await show('vi')).now().textContent).toContain('Các tệp được đọc ngay trên máy tính này, không dùng AI và không tốn chi phí.');
});
