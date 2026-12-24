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
  return { element, now: () => now()!, says: () => now()!.querySelector('p')!.textContent, bar: () => [...now()!.querySelectorAll('svg')].some((item) => item.getAttribute('viewBox') === '0 0 1000 10'),
    button: (name: string) => [...element.querySelectorAll('button')].find((item) => item.textContent === name) };
}
const scan = (stopAt?: number) => app.mind.sources.scan(new AbortController().signal, (_, done) => { if (done === stopAt) app.mind.sources.pause(id, true); });

beforeAll(async () => {
  app = open();
  mkdirSync(join(root, 'Mill'));
  for (const name of ['a', 'b', 'c', 'd', 'e']) writeFileSync(join(root, 'Mill', `${name}.md`), `Note ${name} about the mill.`);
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
  expect((await show('vi')).says()).toBe('Đã dừng sau 2 tệp. 2 bản ghi đã có vẫn được giữ.');
});

test('at the end it says that the files were read without AI, not that nothing will ever use it', async () => {
  app.mind.sources.pause(id, false);
  await scan();
  const over = await show();
  expect(over.now().getAttribute('data-import-now')).toBe('over');
  expect(over.now().textContent).toContain('The files were read on this computer, without AI and at no cost.');
  expect(over.bar()).toBe(true);
  expect((await show('vi')).now().textContent).toContain('Các tệp được đọc ngay trên máy tính này, không dùng AI và không tốn chi phí.');
});
